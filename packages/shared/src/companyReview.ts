// A transport company's verification: it signs up (or later changes its TIN) with its TIN, the
// applicant's ID number and two documents, and a government supervisor approves it or declines it
// with a comment. Until it's approved it can sign in and use the portal, but can't generate a
// bill. A declined company sends its documents again (a new review) or writes to support.
import type { IdType } from './passengers'

export const COMPANY_STATUSES = ['pending', 'approved', 'declined'] as const
export type CompanyStatus = (typeof COMPANY_STATUSES)[number]

// What a company uploads with each review: the applicant's ID (national ID card or passport) and
// the certificate of tax registration (شهادة تسجيل دافع ضريبة)
export const COMPANY_DOCUMENT_TYPES = ['owner_id', 'tax_certificate'] as const
export type CompanyDocumentType = (typeof COMPANY_DOCUMENT_TYPES)[number]

export const MAX_REVIEW_COMMENT = 1_000

// A review's documents, as the government sees them (opened through their own route)
export interface CompanyDocumentRecord {
  id: number
  docType: CompanyDocumentType
  fileName: string
  size: number
}

// One submission and its decision
export interface CompanyReviewRecord {
  id: number
  companyId: number
  companyName: string
  status: CompanyStatus
  tin: string
  idType: IdType
  // The applicant's ID number (personal data: the government's review only)
  idNumber: string
  submittedAt: number
  submittedBy: { fullName: string; username: string; phone: string }
  decidedAt: number | null
  decidedBy: string | null
  // A decline's reason for the company, or an approval's optional note
  comment: string | null
}

export interface CompanyReviewDetails {
  review: CompanyReviewRecord
  documents: CompanyDocumentRecord[]
  // The company's other reviews, newest first
  history: CompanyReviewRecord[]
}

export interface CompanyReviewListQuery {
  status?: CompanyStatus
  page?: number
  pageSize?: number
}

export interface ApproveInput {
  comment?: string
}

export interface DeclineInput {
  comment: string
}

// The fields a new submission sends with its two files (multipart)
export interface VerificationFields {
  tin: string
  idType: IdType
  idNumber: string
}

// The company's own view of its verification (Profile → Verification): its status and its latest
// review, without the ID number
export interface OwnVerification {
  status: CompanyStatus
  latest: {
    tin: string
    idType: IdType
    submittedAt: number
    decidedAt: number | null
    comment: string | null
    documents: { docType: CompanyDocumentType; fileName: string; size: number }[]
  } | null
}

export type CompanyReviewErrorCode =
  | 'review_not_found'
  | 'review_closed'
  | 'review_pending'
  | 'invalid_comment'
  | 'missing_fields'
  | 'invalid_tin'
  | 'tin_taken'
  | 'invalid_id_number'
  | 'invalid_document'
  | 'document_too_large'
  | 'forbidden'

export type CompanyReviewResult<T> =
  { ok: true; data: T } | { ok: false; error: CompanyReviewErrorCode }
