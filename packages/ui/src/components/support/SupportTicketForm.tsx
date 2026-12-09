import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Send } from 'lucide-react'
import {
  MAX_TICKET_MESSAGE,
  MAX_TICKET_SUBJECT,
  type SupportErrorCode,
  type TicketRecord
} from '@amd/shared/support'
import { api } from '@amd/api-client'
import { FieldLabel, FormAlert, TextField } from '../form/fields'
import { useAccount } from '../../lib/account'
import { useRevealErrors } from '../../lib/formErrors'
import { queryClient, queryKeys } from '../../lib/query'
import { useMountedRef } from '../../lib/useMountedRef'

// A support ticket to AMD's developer: the account's username (as it is), a subject, a phone to
// call back on (optional) and the message. Used in the company portal's Support section and in the
// popup that tells a company its account was declined.
function SupportTicketForm({
  initialSubject = '',
  onSent,
  onCancel
}: {
  initialSubject?: string
  onSent: (ticket: TicketRecord) => void
  onCancel?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const account = useAccount()
  const messageId = useId()
  const mounted = useMountedRef()
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const [subject, setSubject] = useState(initialSubject)
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<SupportErrorCode | 'unknown' | null>(null)
  const missing = error === 'invalid_ticket'
  // A field corrected after an empty submission takes its complaint with it
  const edited = (): void => {
    if (error === 'invalid_ticket') setError(null)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!subject.trim() || !message.trim()) {
      setError('invalid_ticket')
      reveal()
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await api.support.send({
        subject,
        phone: phone.trim() || null,
        message
      })
      if (result.ok) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.supportTickets })
        if (mounted.current) {
          setSubject('')
          setPhone('')
          setMessage('')
        }
        onSent(result.data)
      } else if (mounted.current) {
        setError(result.error)
        reveal()
      }
    } catch {
      if (mounted.current) setError('unknown')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  return (
    <form ref={ref} className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {error && <FormAlert message={t(`support.errors.${error}`)} />}
      {/* Locked while it's sent: what's cleared afterwards is what was sent */}
      <fieldset disabled={pending} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={t('support.form.username')} value={account.username} ltr readOnly />
          <TextField
            label={t('support.form.phone')}
            hint={t('support.form.phoneHint')}
            optional
            ltr
            inputMode="tel"
            maxLength={40}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <TextField
          label={t('support.form.subject')}
          maxLength={MAX_TICKET_SUBJECT}
          error={missing && !subject.trim() ? t('common.required') : undefined}
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value)
            edited()
          }}
        />
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={messageId} label={t('support.form.message')} />
          <textarea
            id={messageId}
            className="input min-h-32"
            dir="auto"
            maxLength={MAX_TICKET_MESSAGE}
            aria-invalid={missing && !message.trim() ? true : undefined}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value)
              edited()
            }}
          />
          <p className="field-hint">{t('support.form.messageHint')}</p>
        </div>
      </fieldset>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
          {t('support.form.send')}
        </button>
      </div>
    </form>
  )
}

export default SupportTicketForm
