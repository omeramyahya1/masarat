import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, LifeBuoy, ShieldAlert, Upload } from 'lucide-react'
import type { AuthUser } from '@amd/shared/auth'
import { api } from '@amd/api-client'
import SupportTicketDialog from '@amd/ui/components/support/SupportTicketDialog'
import Modal from '@amd/ui/components/ui/Modal'
import Toast from '@amd/ui/components/ui/Toast'
import { useCan } from '@amd/ui/lib/account'

// How often a company waiting for its verification asks whether it's been decided
const POLL_MS = 2 * 60 * 1000

// A declined decision's popup is shown once per browser session (per decision)
const dismissedKey = (reviewedAt: number | null): string => `amd.declined.${reviewedAt ?? 0}`
const wasDismissed = (key: string): boolean => {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
const markDismissed = (key: string): void => {
  try {
    sessionStorage.setItem(key, '1')
  } catch {
    // Without storage the popup shows again on the next page load
  }
}

// What the company's verification means for the member, at the top of the portal: a banner while
// it's pending or declined, a toast once it's approved, and, for those who can send the documents,
// a popup with the supervisor's comment once it's declined. While it waits, the portal asks every
// two minutes (and when the window comes back into focus) whether it's been decided.
function CompanyStatusNotices({
  user,
  onUserChange,
  onOpenVerification
}: {
  user: AuthUser
  onUserChange: (user: AuthUser) => void
  onOpenVerification: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const can = useCan()
  const titleId = useId()
  const company = user.company
  const status = company?.status ?? 'approved'
  const waiting = status !== 'approved'
  const declinedKey = dismissedKey(company?.reviewedAt ?? null)
  const [popupClosed, setPopupClosed] = useState(() => wasDismissed(declinedKey))
  const [support, setSupport] = useState(false)
  const [toast, setToast] = useState(false)
  // The shell passes a new function each time it draws: the effects read the latest one
  const changeUser = useRef(onUserChange)
  useEffect(() => {
    changeUser.current = onUserChange
  })

  // Asks again while the company waits for its decision
  useEffect(() => {
    if (!waiting) return
    // Answers from a state that has moved on (cleaned up, or overtaken by a newer request) are
    // dropped, so a late one can't put back an older status
    let active = true
    let latest = 0
    const refresh = (): void => {
      const asked = ++latest
      void api.auth.getSession().then((fresh) => {
        if (!active || asked !== latest) return
        if (
          fresh?.company &&
          (fresh.company.status !== company?.status ||
            fresh.company.reviewedAt !== company?.reviewedAt)
        )
          changeUser.current(fresh)
      })
    }
    const timer = setInterval(refresh, POLL_MS)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [waiting, company?.status, company?.reviewedAt])

  // The approval, said once: shown as soon as the account says so, and the server told that this
  // member has seen it (the account then stops saying it)
  // The decision announced (its time): a later approval, after a TIN change, is announced too
  const [announced, setAnnounced] = useState<number | null>(null)
  const decidedAt = company?.reviewedAt ?? null
  if (user.approvalNotice && announced !== decidedAt) {
    setAnnounced(decidedAt)
    setToast(true)
  }
  useEffect(() => {
    if (!user.approvalNotice) return
    void api.auth.approvalSeen()
    changeUser.current({ ...user, approvalNotice: false })
  }, [user])

  // A new decision opens the popup again
  const [popupFor, setPopupFor] = useState(declinedKey)
  if (popupFor !== declinedKey) {
    setPopupFor(declinedKey)
    setPopupClosed(wasDismissed(declinedKey))
  }

  const closePopup = useCallback((): void => {
    markDismissed(declinedKey)
    setPopupClosed(true)
  }, [declinedKey])
  const closeToast = useCallback(() => setToast(false), [])

  if (!company) return null
  const canSend = can('company.profile')

  return (
    <>
      {toast && <Toast message={t('verification.approvedToast')} onClose={closeToast} />}
      {waiting && (
        <div
          className={`border-b px-6 py-2.5 text-sm ${
            status === 'declined'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
            {status === 'declined' ? <ShieldAlert size={16} /> : <Clock size={16} />}
            <span className="flex-1">{t(`verification.banner.${status}`)}</span>
            {canSend && status === 'declined' && (
              <button type="button" className="link text-sm" onClick={onOpenVerification}>
                {t('verification.resend')}
              </button>
            )}
          </div>
        </div>
      )}
      {status === 'declined' && canSend && !popupClosed && !support && (
        <Modal labelledBy={titleId} className="max-w-lg" onClose={closePopup}>
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <ShieldAlert size={28} className="shrink-0 text-red-700" />
              <h2 id={titleId} className="text-lg font-semibold text-stone-900">
                {t('verification.declinedTitle')}
              </h2>
            </div>
            <p className="text-sm text-stone-600">{t('verification.declinedBody')}</p>
            {company.reviewComment && (
              <blockquote
                className="rounded-lg border border-red-200 bg-red-50/60 p-3 text-sm whitespace-pre-line text-red-900"
                dir="auto"
              >
                {company.reviewComment}
              </blockquote>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-secondary" onClick={closePopup}>
                {t('common.close')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  closePopup()
                  setSupport(true)
                }}
              >
                <LifeBuoy size={16} />
                {t('verification.contactSupport')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  closePopup()
                  onOpenVerification()
                }}
              >
                <Upload size={16} />
                {t('verification.resend')}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {support && (
        <SupportTicketDialog
          initialSubject={t('verification.supportSubject')}
          onClose={() => setSupport(false)}
        />
      )}
    </>
  )
}

export default CompanyStatusNotices
