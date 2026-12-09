// A transport company's verification (packages/shared/src/companyReview.ts). A company sends its
// TIN, its applicant's ID number and two documents (the ID and the certificate of tax
// registration) at sign-up, again after a decline, or to change its TIN once approved; each is a
// review a government supervisor approves or declines with a comment. The company is `pending`
// until its latest review is decided, and generates bills only once approved (billing.ts).
//
// The files go straight to object storage under company-documents/ (not documents/, which the
// trip uploads' daily sweep cleans), and are deleted again if their review can't be saved.
import { randomBytes } from 'crypto'
import { basename } from 'path'
import { and, count, desc, eq, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { companies, companyDocuments, companyReviews, getDb, isUniqueViolation, users } from '../db'
import { MAX_TIN_LENGTH, type AuthUser } from '@amd/shared/auth'
import {
  MAX_REVIEW_COMMENT,
  type CompanyDocumentType,
  type CompanyReviewDetails,
  type CompanyReviewListQuery,
  type CompanyReviewRecord,
  type CompanyReviewResult,
  type CompanyStatus,
  type OwnVerification,
  type VerificationFields
} from '@amd/shared/companyReview'
import { DEFAULT_PAGE_SIZE, isPageSize, type Page } from '@amd/shared/paging'
import { ID_TYPES, normalizeIdNumber, type IdType } from '@amd/shared/passengers'
import { CONTENT_TYPES, checkUpload, removeStoredObjects } from './documents'
import { objectStore } from './storage'
import type { Tx } from './companies'

type Db = ReturnType<typeof getDb> | Tx

export const isTinConflict = (error: unknown): boolean =>
  isUniqueViolation(error, 'companies_tin_idx')

// --- The submission -------------------------------------------------------------------------------

export interface UploadedFile {
  name: string
  bytes: Uint8Array
}

export interface StoredFile {
  docType: CompanyDocumentType
  fileName: string
  storedName: string
  size: number
}

type FieldsResult =
  | { ok: true; data: { tin: string; idType: IdType; idNumber: string } }
  | { ok: false; error: 'missing_fields' | 'invalid_tin' | 'invalid_id_number' }

// The TIN and the applicant's ID as sent, checked and normalized
export function checkVerificationFields(fields: Partial<VerificationFields>): FieldsResult {
  const tin = typeof fields.tin === 'string' ? fields.tin.trim() : ''
  const rawId = typeof fields.idNumber === 'string' ? fields.idNumber.trim() : ''
  if (!tin || !rawId || !fields.idType) return { ok: false, error: 'missing_fields' }
  if (tin.length > MAX_TIN_LENGTH) return { ok: false, error: 'invalid_tin' }
  if (!ID_TYPES.includes(fields.idType)) return { ok: false, error: 'invalid_id_number' }
  const idNumber = normalizeIdNumber(fields.idType, rawId)
  if (!idNumber) return { ok: false, error: 'invalid_id_number' }
  return { ok: true, data: { tin, idType: fields.idType, idNumber } }
}

// Another real company has this TIN (checked before the files are stored; the unique index decides)
export async function tinTaken(tin: string, exceptCompanyId?: number): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: companies.id })
    .from(companies)
    .where(
      and(
        eq(companies.tin, tin),
        eq(companies.isDemo, false),
        exceptCompanyId === undefined ? undefined : ne(companies.id, exceptCompanyId)
      )
    )
    .limit(1)
  return Boolean(row)
}

// Checks both files, then stores them; nothing is stored unless both are acceptable
export async function storeCompanyFiles(
  files: Record<CompanyDocumentType, UploadedFile>
): Promise<
  { ok: true; data: StoredFile[] } | { ok: false; error: 'invalid_document' | 'document_too_large' }
> {
  const entries = Object.entries(files) as [CompanyDocumentType, UploadedFile][]
  const checked: { docType: CompanyDocumentType; file: UploadedFile; extension: string }[] = []
  for (const [docType, file] of entries) {
    const result = checkUpload(file.name, file.bytes)
    if (!result.ok) return result
    checked.push({ docType, file, extension: result.extension })
  }
  const stored: StoredFile[] = []
  try {
    for (const { docType, file, extension } of checked) {
      const storedName = `company-documents/${randomBytes(16).toString('hex')}.${extension}`
      await objectStore.put(storedName, file.bytes, CONTENT_TYPES[extension])
      stored.push({
        docType,
        fileName: basename(file.name),
        storedName,
        size: file.bytes.byteLength
      })
    }
  } catch (err) {
    await removeStoredObjects(stored.map((f) => f.storedName))
    throw err
  }
  return { ok: true, data: stored }
}

// A new pending review with its files, in the caller's transaction
export async function insertReview(
  tx: Tx,
  values: {
    companyId: number
    submittedBy: number
    tin: string
    idType: IdType
    idNumber: string
    files: StoredFile[]
  }
): Promise<number> {
  const [review] = await tx
    .insert(companyReviews)
    .values({
      companyId: values.companyId,
      submittedBy: values.submittedBy,
      tin: values.tin,
      idType: values.idType,
      idNumber: values.idNumber
    })
    .returning({ id: companyReviews.id })
  await tx.insert(companyDocuments).values(
    values.files.map((file) => ({
      reviewId: review.id,
      companyId: values.companyId,
      ...file
    }))
  )
  return review.id
}

// The company sends its documents again: after a decline, or to change its TIN once approved.
// The company is pending again (it can't bill) until the new review is decided.
export async function submitVerification(
  user: AuthUser,
  fields: Partial<VerificationFields>,
  files: Record<CompanyDocumentType, UploadedFile>
): Promise<CompanyReviewResult<null>> {
  const company = user.company
  if (!company) return { ok: false, error: 'forbidden' }
  if (company.status === 'pending') return { ok: false, error: 'review_pending' }
  const checked = checkVerificationFields(fields)
  if (!checked.ok) return checked
  const { tin, idType, idNumber } = checked.data
  if (await tinTaken(tin, company.id)) return { ok: false, error: 'tin_taken' }
  const stored = await storeCompanyFiles(files)
  if (!stored.ok) return stored
  try {
    const result = await getDb().transaction(async (tx): Promise<CompanyReviewResult<null>> => {
      // Locked: a decision or another submission at the same moment waits
      const [current] = await tx
        .select({ status: companies.status })
        .from(companies)
        .where(eq(companies.id, company.id))
        .for('update')
      if (!current) return { ok: false, error: 'forbidden' }
      if (current.status === 'pending') return { ok: false, error: 'review_pending' }
      await insertReview(tx, {
        companyId: company.id,
        submittedBy: user.id,
        tin,
        idType,
        idNumber,
        files: stored.data
      })
      await tx
        .update(companies)
        .set({ status: 'pending', tin, reviewComment: null })
        .where(eq(companies.id, company.id))
      return { ok: true, data: null }
    })
    if (!result.ok) await removeStoredObjects(stored.data.map((f) => f.storedName))
    return result
  } catch (error) {
    await removeStoredObjects(stored.data.map((f) => f.storedName))
    if (isTinConflict(error)) return { ok: false, error: 'tin_taken' }
    throw error
  }
}

// --- The government's review ---------------------------------------------------------------------

const submitter = alias(users, 'review_submitter')
const decider = alias(users, 'review_decider')

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- a query builder's type
const selectReviews = (db: Db = getDb()) =>
  db
    .select({
      id: companyReviews.id,
      companyId: companyReviews.companyId,
      companyName: companies.name,
      status: companyReviews.status,
      tin: companyReviews.tin,
      idType: companyReviews.idType,
      idNumber: companyReviews.idNumber,
      submittedAt: companyReviews.createdAt,
      submitterName: submitter.fullName,
      submitterUsername: submitter.username,
      submitterPhone: submitter.phone,
      decidedAt: companyReviews.decidedAt,
      decidedBy: decider.fullName,
      comment: companyReviews.comment
    })
    .from(companyReviews)
    .innerJoin(companies, eq(companyReviews.companyId, companies.id))
    .innerJoin(submitter, eq(companyReviews.submittedBy, submitter.id))
    .leftJoin(decider, eq(companyReviews.decidedBy, decider.id))

type ReviewRow = Awaited<ReturnType<typeof selectReviews>>[number]

const toRecord = (row: ReviewRow): CompanyReviewRecord => ({
  id: row.id,
  companyId: row.companyId,
  companyName: row.companyName,
  status: row.status,
  tin: row.tin,
  idType: row.idType,
  idNumber: row.idNumber,
  submittedAt: row.submittedAt.getTime(),
  submittedBy: {
    fullName: row.submitterName,
    username: row.submitterUsername,
    phone: row.submitterPhone
  },
  decidedAt: row.decidedAt?.getTime() ?? null,
  decidedBy: row.decidedBy,
  comment: row.comment
})

// The supervisors' list: pending first by default, newest first, a page at a time
export async function listCompanyReviews(
  query: CompanyReviewListQuery
): Promise<Page<CompanyReviewRecord>> {
  const pageSize = isPageSize(query.pageSize) ? query.pageSize : DEFAULT_PAGE_SIZE
  const where = query.status ? eq(companyReviews.status, query.status) : undefined
  const db = getDb()
  const [[{ total }], [{ overall }]] = await Promise.all([
    db.select({ total: count() }).from(companyReviews).where(where),
    db.select({ overall: count() }).from(companyReviews)
  ])
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), pages)
  const rows = await selectReviews()
    .where(where)
    .orderBy(desc(companyReviews.createdAt), desc(companyReviews.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
  return { rows: rows.map(toRecord), total, overall, page, pageSize }
}

export async function getCompanyReview(
  reviewId: number
): Promise<CompanyReviewResult<CompanyReviewDetails>> {
  const [row] = await selectReviews().where(eq(companyReviews.id, reviewId)).limit(1)
  if (!row) return { ok: false, error: 'review_not_found' }
  const [documents, history] = await Promise.all([
    getDb()
      .select({
        id: companyDocuments.id,
        docType: companyDocuments.docType,
        fileName: companyDocuments.fileName,
        size: companyDocuments.size
      })
      .from(companyDocuments)
      .where(eq(companyDocuments.reviewId, reviewId))
      .orderBy(companyDocuments.docType),
    selectReviews()
      .where(and(eq(companyReviews.companyId, row.companyId), ne(companyReviews.id, reviewId)))
      .orderBy(desc(companyReviews.createdAt), desc(companyReviews.id))
  ])
  return { ok: true, data: { review: toRecord(row), documents, history: history.map(toRecord) } }
}

// A review's file, for the government's preview
export async function companyDocumentFile(
  documentId: number
): Promise<{ key: string; fileName: string } | undefined> {
  const [doc] = await getDb()
    .select({ key: companyDocuments.storedName, fileName: companyDocuments.fileName })
    .from(companyDocuments)
    .where(eq(companyDocuments.id, documentId))
    .limit(1)
  return doc
}

// A supervisor approves (an optional note) or declines (a comment the company reads) the pending
// review; the company becomes approved or declined with it
export async function decideReview(
  reviewId: number,
  deciderId: number,
  decision: Exclude<CompanyStatus, 'pending'>,
  rawComment: string | undefined
): Promise<CompanyReviewResult<CompanyReviewDetails>> {
  const comment = rawComment?.trim() || null
  if (decision === 'declined' && !comment) return { ok: false, error: 'invalid_comment' }
  if (comment && comment.length > MAX_REVIEW_COMMENT) return { ok: false, error: 'invalid_comment' }
  const result = await getDb().transaction(async (tx): Promise<CompanyReviewResult<null>> => {
    // The review locked, then its company: a resubmission at the same moment waits
    const [review] = await tx
      .select({ status: companyReviews.status, companyId: companyReviews.companyId })
      .from(companyReviews)
      .where(eq(companyReviews.id, reviewId))
      .for('update')
    if (!review) return { ok: false, error: 'review_not_found' }
    if (review.status !== 'pending') return { ok: false, error: 'review_closed' }
    const decidedAt = new Date()
    await tx
      .update(companyReviews)
      .set({ status: decision, decidedBy: deciderId, decidedAt, comment })
      .where(eq(companyReviews.id, reviewId))
    await tx
      .update(companies)
      .set({ status: decision, reviewedAt: decidedAt, reviewComment: comment })
      .where(eq(companies.id, review.companyId))
    return { ok: true, data: null }
  })
  return result.ok ? getCompanyReview(reviewId) : result
}

// --- The company's own view -----------------------------------------------------------------------

export async function ownVerification(companyId: number): Promise<OwnVerification> {
  const [[company], [latest]] = await Promise.all([
    getDb().select({ status: companies.status }).from(companies).where(eq(companies.id, companyId)),
    getDb()
      .select()
      .from(companyReviews)
      .where(eq(companyReviews.companyId, companyId))
      .orderBy(desc(companyReviews.createdAt), desc(companyReviews.id))
      .limit(1)
  ])
  if (!latest) return { status: company?.status ?? 'pending', latest: null }
  const documents = await getDb()
    .select({
      docType: companyDocuments.docType,
      fileName: companyDocuments.fileName,
      size: companyDocuments.size
    })
    .from(companyDocuments)
    .where(eq(companyDocuments.reviewId, latest.id))
    .orderBy(companyDocuments.docType)
  return {
    status: company?.status ?? 'pending',
    latest: {
      tin: latest.tin,
      idType: latest.idType,
      submittedAt: latest.createdAt.getTime(),
      decidedAt: latest.decidedAt?.getTime() ?? null,
      comment: latest.comment,
      documents
    }
  }
}

// The member has seen their company's approval: the portal doesn't say it again
export async function markApprovalSeen(userId: number): Promise<void> {
  await getDb()
    .update(users)
    .set({ reviewSeenAt: sql`now()` })
    .where(eq(users.id, userId))
}
