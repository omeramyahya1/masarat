import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Clock, FileText, LoaderCircle, ShieldAlert } from 'lucide-react'
import { MAX_TIN_LENGTH, type AuthUser } from '@amd/shared/auth'
import type { CompanyReviewErrorCode, CompanyStatus } from '@amd/shared/companyReview'
import { api } from '@amd/api-client'
import VerificationInputs from '@amd/ui/components/company/VerificationInputs'
import {
  EMPTY_VERIFICATION,
  fileProblem,
  type VerificationDraft
} from '@amd/ui/components/company/verification'
import { FormAlert, TextField } from '@amd/ui/components/form/fields'
import { useCan } from '@amd/ui/lib/account'
import { useFormat } from '@amd/ui/lib/format'
import { useRevealErrors } from '@amd/ui/lib/formErrors'
import { queryKeys, unwrap } from '@amd/ui/lib/query'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'

const STATUS_STYLE: Record<CompanyStatus, { icon: typeof Clock; className: string }> = {
  pending: { icon: Clock, className: 'border-amber-200 bg-amber-50/60 text-amber-900' },
  approved: { icon: BadgeCheck, className: 'border-brand-100 bg-brand-50/60 text-brand-900' },
  declined: { icon: ShieldAlert, className: 'border-red-200 bg-red-50/60 text-red-900' }
}

type FormError = CompanyReviewErrorCode | 'unknown'

// The company's verification: its status, what it last sent and the supervisor's comment; and,
// with company.profile, sending the documents again (after a decline, or to change the TIN)
function VerificationCard({
  user,
  onUserChange,
  startOpen = false
}: {
  user: AuthUser
  onUserChange: (user: AuthUser) => void
  // Opened from the popup that says the company was declined
  startOpen?: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const format = useFormat()
  const can = useCan()
  const mounted = useMountedRef()
  const queryClient = useQueryClient()
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const query = useQuery({
    queryKey: queryKeys.verification,
    queryFn: () => unwrap(api.company.verification())
  })
  const status = user.company?.status ?? 'pending'
  const canSend = can('company.profile') && status !== 'pending'
  const [open, setOpen] = useState(startOpen)
  const [tin, setTin] = useState(user.company?.tin ?? '')
  const [draft, setDraft] = useState<VerificationDraft>(EMPTY_VERIFICATION)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  const [sent, setSent] = useState(false)
  if (!user.company) return null
  const latest = query.data?.latest ?? null
  const { icon: Icon, className } = STATUS_STYLE[status]

  const fileError = (docType: 'owner_id' | 'tax_certificate'): string | null => {
    const file = draft.files[docType]
    if (!file) return error === 'missing_fields' ? t('common.required') : null
    const problem = fileProblem(file)
    return problem ? t(`auth.errors.${problem}`) : null
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const { owner_id: idDocument, tax_certificate: taxCertificate } = draft.files
    const fail = (code: FormError): void => {
      setError(code)
      reveal()
    }
    if (!tin.trim() || !draft.idNumber.trim() || !idDocument || !taxCertificate)
      return fail('missing_fields')
    const problem = fileProblem(idDocument) ?? fileProblem(taxCertificate)
    if (problem) return fail(problem)
    setPending(true)
    setError(null)
    try {
      const result = await api.company.submitVerification(
        { tin, idType: draft.idType, idNumber: draft.idNumber },
        { idDocument, taxCertificate }
      )
      if (!mounted.current) return
      if (!result.ok) return fail(result.error)
      // Sent: a failure to refresh what's shown afterwards doesn't make it a failure
      void queryClient.invalidateQueries({ queryKey: queryKeys.verification })
      try {
        const refreshed = await api.auth.getSession()
        if (refreshed && mounted.current) onUserChange(refreshed)
      } catch {
        // The banner catches up on its next check
      }
      setOpen(false)
      setDraft(EMPTY_VERIFICATION)
      setSent(true)
    } catch {
      if (mounted.current) fail('unknown')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  return (
    <section className="card flex max-w-2xl flex-col gap-5 p-6">
      <h3 className="text-sm font-semibold text-stone-900">{t('verification.title')}</h3>
      {sent && <FormAlert tone="success" message={t('verification.sent')} />}
      <div className={`flex gap-3 rounded-lg border p-4 text-sm ${className}`}>
        <Icon size={20} className="mt-0.5 shrink-0" />
        <div className="flex flex-col gap-1">
          <span className="font-semibold">{t(`verification.status.${status}`)}</span>
          <span>{t(`verification.statusBody.${status}`)}</span>
          {user.company.reviewComment && (
            <p className="mt-1 whitespace-pre-line" dir="auto">
              <span className="font-medium">{t('verification.comment')}: </span>
              {user.company.reviewComment}
            </p>
          )}
        </div>
      </div>

      {latest && (
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div className="flex flex-col">
            <dt className="text-xs text-stone-500">{t('auth.fields.tin')}</dt>
            <dd dir="ltr" className="rtl:text-right">
              {latest.tin}
            </dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-xs text-stone-500">{t('verification.sentAt')}</dt>
            <dd>{format.dateTime(latest.submittedAt)}</dd>
          </div>
          <div className="flex flex-col sm:col-span-2">
            <dt className="text-xs text-stone-500">{t('verification.documents')}</dt>
            <dd className="flex flex-col gap-1">
              {latest.documents.map((doc) => (
                <span key={doc.docType} className="flex items-center gap-2">
                  <FileText size={14} className="shrink-0 text-stone-400" />
                  {t(`companyDocuments.${doc.docType}`)}:{' '}
                  <bdi className="truncate text-stone-600">{doc.fileName}</bdi>
                </span>
              ))}
            </dd>
          </div>
        </dl>
      )}

      {canSend && !open && (
        <div>
          <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
            {t(status === 'declined' ? 'verification.resend' : 'verification.changeTin')}
          </button>
        </div>
      )}

      {canSend && open && (
        <form
          ref={ref}
          className="flex flex-col gap-4 border-t border-stone-200 pt-5"
          onSubmit={handleSubmit}
          noValidate
        >
          <p className="text-sm text-stone-600">
            {t(status === 'declined' ? 'verification.resendHint' : 'verification.changeTinHint')}
          </p>
          {error && error !== 'missing_fields' && <FormAlert message={t(`auth.errors.${error}`)} />}
          <TextField
            label={t('auth.fields.tin')}
            hint={t('auth.fields.tinHint')}
            maxLength={MAX_TIN_LENGTH}
            ltr
            autoComplete="off"
            error={
              error === 'missing_fields' && !tin.trim()
                ? t('common.required')
                : error === 'tin_taken' || error === 'invalid_tin'
                  ? t(`auth.errors.${error}`)
                  : null
            }
            value={tin}
            onChange={(e) => setTin(e.target.value)}
          />
          <VerificationInputs
            value={draft}
            onChange={setDraft}
            idError={
              error === 'missing_fields' && !draft.idNumber.trim()
                ? t('common.required')
                : error === 'invalid_id_number'
                  ? t('auth.errors.invalid_id_number')
                  : null
            }
            fileErrors={{
              owner_id: fileError('owner_id'),
              tax_certificate: fileError('tax_certificate')
            }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending && <LoaderCircle size={16} className="animate-spin" />}
              {t('verification.send')}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

export default VerificationCard
