import { useId, useState, type FormEvent } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BadgeCheck, Eye, FileText, LoaderCircle, ShieldX } from 'lucide-react'
import {
  COMPANY_STATUSES,
  MAX_REVIEW_COMMENT,
  type CompanyReviewErrorCode,
  type CompanyReviewRecord,
  type CompanyStatus
} from '@amd/shared/companyReview'
import { DEFAULT_PAGE_SIZE, type PageSize } from '@amd/shared/paging'
import { formatSudanPhone } from '@amd/shared/phone'
import { api } from '@amd/api-client'
import { FieldLabel, FormAlert } from '@amd/ui/components/form/fields'
import DocumentPreview from '@amd/ui/components/trips/DocumentPreview'
import Modal from '@amd/ui/components/ui/Modal'
import Pagination from '@amd/ui/components/ui/Pagination'
import { useFormat } from '@amd/ui/lib/format'
import { errorCode, queryKeys, unwrap } from '@amd/ui/lib/query'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'
import { useSessionState } from '@amd/ui/lib/useSessionState'
import { Card, Segmented } from './parts'

type StatusFilter = CompanyStatus | 'all'
type Decision = 'approve' | 'decline'

const STATUS_STYLES: Record<CompanyStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-brand-50 text-brand-800 ring-brand-100',
  declined: 'bg-red-50 text-red-800 ring-red-200'
}

function StatusPill({ status }: { status: CompanyStatus }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_STYLES[status]}`}
    >
      {t(`approvals.statuses.${status}`)}
    </span>
  )
}

// Approve (an optional note) or decline (a comment the company reads)
function DecisionDialog({
  reviewId,
  decision,
  onClose,
  onDecided
}: {
  reviewId: number
  decision: Decision
  onClose: () => void
  onDecided: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = useId()
  const commentId = useId()
  const mounted = useMountedRef()
  const [comment, setComment] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<CompanyReviewErrorCode | 'unknown' | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (decision === 'decline' && !comment.trim()) return setError('invalid_comment')
    setPending(true)
    setError(null)
    try {
      const result =
        decision === 'approve'
          ? await api.govt.companyReviews.approve(reviewId, comment.trim() ? { comment } : {})
          : await api.govt.companyReviews.decline(reviewId, { comment })
      if (result.ok) return onDecided()
      if (mounted.current) setError(result.error)
    } catch {
      if (mounted.current) setError('unknown')
    }
    if (mounted.current) setPending(false)
  }

  return (
    <Modal labelledBy={titleId} className="max-w-lg" onClose={() => !pending && onClose()}>
      <h2 id={titleId} className="mb-1 text-lg font-semibold text-stone-900">
        {t(`approvals.${decision}.title`)}
      </h2>
      <p className="mb-4 text-sm text-stone-500">{t(`approvals.${decision}.body`)}</p>
      <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        {error && <FormAlert message={t(`approvals.errors.${error}`)} />}
        <div className="flex flex-col gap-1.5">
          <FieldLabel
            htmlFor={commentId}
            label={t(`approvals.${decision}.comment`)}
            optional={decision === 'approve'}
          />
          <textarea
            id={commentId}
            className="input min-h-28"
            dir="auto"
            autoFocus
            maxLength={MAX_REVIEW_COMMENT}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <p className="field-hint">{t('approvals.commentHint')}</p>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className={`btn ${decision === 'approve' ? 'btn-primary' : 'btn-danger'}`}
            disabled={pending}
          >
            {pending && <LoaderCircle size={16} className="animate-spin" />}
            {t(`approvals.${decision}.confirm`)}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// One review: the company, its TIN, the applicant and their ID, the documents (previewed in the
// page), the company's earlier reviews, and the decision
function ReviewDetails({
  reviewId,
  onBack
}: {
  reviewId: number
  onBack: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const queryClient = useQueryClient()
  const [preview, setPreview] = useState<number | null>(null)
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const query = useQuery({
    queryKey: queryKeys.companyReview(reviewId),
    queryFn: () => unwrap(api.govt.companyReviews.get(reviewId))
  })
  const details = query.data
  const error = errorCode<string>(query.error)

  const row = (label: string, value: React.ReactNode): React.JSX.Element => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="text-sm text-stone-900">{value}</dd>
    </div>
  )
  const decided = (review: CompanyReviewRecord): string | null =>
    review.decidedAt
      ? t('approvals.decidedBy', {
          name: review.decidedBy ?? '',
          date: format.dateTime(review.decidedAt)
        })
      : null

  return (
    <section className="flex flex-col gap-4">
      <div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
          <ArrowLeft size={16} className="rtl:-scale-x-100" />
          {t('approvals.back')}
        </button>
      </div>
      {!details ? (
        error ? (
          <FormAlert message={t(`approvals.errors.${error}`, t('approvals.errors.unknown'))} />
        ) : (
          <div className="flex justify-center py-16 text-stone-400">
            <LoaderCircle className="animate-spin" />
          </div>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold text-stone-900">
                <bdi>{details.review.companyName}</bdi>
              </h2>
              <span className="text-xs text-stone-500">
                {t('approvals.sentAt', { date: format.dateTime(details.review.submittedAt) })}
              </span>
            </div>
            <StatusPill status={details.review.status} />
          </div>

          {details.review.status === 'pending' ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setDeciding('approve')}
              >
                <BadgeCheck size={16} />
                {t('approvals.approve.action')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDeciding('decline')}
              >
                <ShieldX size={16} />
                {t('approvals.decline.action')}
              </button>
            </div>
          ) : (
            <p className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
              {decided(details.review)}
              {details.review.comment && (
                <span className="mt-1 block whitespace-pre-line" dir="auto">
                  {details.review.comment}
                </span>
              )}
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('approvals.company')}>
              <dl className="grid gap-3 sm:grid-cols-2">
                {row(t('auth.fields.tin'), <bdi dir="ltr">{details.review.tin}</bdi>)}
                {row(t('approvals.applicant'), <bdi>{details.review.submittedBy.fullName}</bdi>)}
                {row(
                  t('auth.fields.username'),
                  <bdi dir="ltr">{details.review.submittedBy.username}</bdi>
                )}
                {row(
                  t('auth.fields.phone'),
                  <bdi dir="ltr">{formatSudanPhone(details.review.submittedBy.phone)}</bdi>
                )}
                {row(t('verification.idType'), t(`idTypes.${details.review.idType}`))}
                {row(t('verification.idNumber'), <bdi dir="ltr">{details.review.idNumber}</bdi>)}
              </dl>
            </Card>
            <Card title={t('verification.documents')}>
              <ul className="flex flex-col gap-2">
                {details.documents.map((doc, index) => (
                  <li
                    key={doc.id}
                    className="flex items-center gap-3 rounded-lg border border-stone-200 px-3 py-2.5"
                  >
                    <FileText size={18} className="shrink-0 text-stone-400" />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm font-medium text-stone-800">
                        {t(`companyDocuments.${doc.docType}`)}
                      </span>
                      <span className="truncate text-xs text-stone-500" dir="auto">
                        {doc.fileName} · {format.fileSize(doc.size)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setPreview(index)}
                    >
                      <Eye size={16} />
                      {t('approvals.view')}
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {details.history.length > 0 && (
            <Card title={t('approvals.history')}>
              <ul className="flex flex-col divide-y divide-stone-100">
                {details.history.map((review) => (
                  <li key={review.id} className="flex flex-col gap-1 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill status={review.status} />
                      <span className="text-stone-600">
                        {t('approvals.sentAt', { date: format.dateTime(review.submittedAt) })}
                      </span>
                      <span className="text-stone-500">
                        · {t('auth.fields.tin')}: <bdi dir="ltr">{review.tin}</bdi>
                      </span>
                    </div>
                    {decided(review) && <span className="text-stone-500">{decided(review)}</span>}
                    {review.comment && (
                      <span className="whitespace-pre-line text-stone-700" dir="auto">
                        {review.comment}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {preview !== null && (
            <DocumentPreview
              documents={details.documents}
              startIndex={preview}
              load={api.govt.companyReviews.documentFile}
              labelKey={(docType) => `companyDocuments.${docType}`}
              onClose={() => setPreview(null)}
            />
          )}
          {deciding && (
            <DecisionDialog
              reviewId={reviewId}
              decision={deciding}
              onClose={() => setDeciding(null)}
              onDecided={() => {
                setDeciding(null)
                void queryClient.invalidateQueries({ queryKey: ['govt', 'companyReviews'] })
                void queryClient.invalidateQueries({ queryKey: queryKeys.companyReview(reviewId) })
              }}
            />
          )}
        </>
      )}
    </section>
  )
}

// Government portal → Company approvals (supervisors and the admin): the companies waiting for
// their verification (pending by default), and each one's documents and decision
function CompanyApprovals(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const [status, setStatus] = useSessionState<StatusFilter>('govt.approvals.status', 'pending')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE)
  const [open, setOpen] = useState<number | null>(null)
  const request = { status: status === 'all' ? undefined : status, page, pageSize }
  const query = useQuery({
    queryKey: queryKeys.companyReviews(request),
    queryFn: () => unwrap(api.govt.companyReviews.list(request)),
    placeholderData: keepPreviousData
  })
  const data = query.data ?? null

  if (open !== null) return <ReviewDetails reviewId={open} onBack={() => setOpen(null)} />

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-stone-900">{t('approvals.title')}</h2>
          <p className="max-w-2xl text-sm text-stone-500">{t('approvals.subtitle')}</p>
        </div>
        <Segmented
          label={t('approvals.filter')}
          options={[...COMPANY_STATUSES, 'all' as const].map((value) => ({
            value,
            label: value === 'all' ? t('approvals.all') : t(`approvals.statuses.${value}`)
          }))}
          value={status}
          onChange={(next) => {
            setStatus(next)
            setPage(1)
          }}
        />
      </div>

      {!data ? (
        query.isError ? (
          <FormAlert message={t('approvals.errors.unknown')} />
        ) : (
          <div className="flex justify-center py-16 text-stone-400">
            <LoaderCircle className="animate-spin" />
          </div>
        )
      ) : data.rows.length === 0 ? (
        <p className="card py-12 text-center text-sm text-stone-500">{t('approvals.empty')}</p>
      ) : (
        <>
          <div className="card overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('approvals.company')}</th>
                  <th>{t('auth.fields.tin')}</th>
                  <th>{t('approvals.applicant')}</th>
                  <th>{t('approvals.sent')}</th>
                  <th>{t('approvals.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((review) => (
                  <tr
                    key={review.id}
                    className="cursor-pointer hover:bg-stone-50"
                    tabIndex={0}
                    onClick={() => setOpen(review.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setOpen(review.id)
                      }
                    }}
                  >
                    <td className="font-medium text-stone-900">
                      <bdi>{review.companyName}</bdi>
                    </td>
                    <td>
                      <bdi dir="ltr">{review.tin}</bdi>
                    </td>
                    <td>
                      <bdi>{review.submittedBy.fullName}</bdi>
                    </td>
                    <td className="whitespace-nowrap">{format.dateTime(review.submittedAt)}</td>
                    <td>
                      <StatusPill status={review.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size)
              setPage(1)
            }}
          />
        </>
      )}
    </section>
  )
}

export default CompanyApprovals
