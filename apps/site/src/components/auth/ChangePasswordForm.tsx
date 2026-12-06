import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { PASSWORD_MIN_LENGTH, type AuthUser } from '@masarat/shared/auth'
import { FormError, PasswordField, SubmitButton } from '@masarat/ui/components/auth/fields'
import { useAuthSubmit } from '@masarat/ui/components/auth/useAuthSubmit'
import { fieldErrorsOf, useRevealErrors } from '@masarat/ui/lib/formErrors'
import { api } from '@masarat/api-client'

// Replaces the user's password; required before anything else when it's a temporary one
function ChangePasswordForm({
  onChanged
}: {
  onChanged: (user: AuthUser) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const { error, pending, setError, submit } = useAuthSubmit(onChanged, reveal)
  const values = { current, next, confirm }
  const fieldError = fieldErrorsOf(
    error && t(`auth.errors.${error}`),
    error,
    {
      wrong_password: 'current',
      weak_password: 'next',
      same_password: 'next',
      password_mismatch: 'confirm'
    },
    {
      required: ['current', 'next', 'confirm'],
      empty: (field) => !values[field],
      text: t('common.required')
    }
  )

  // An error about a field goes once it's edited (a missing field clears by itself as it's filled
  // in; a mismatch with either new password)
  const clearAbout = (field: keyof typeof values): void => {
    if (!error || error === 'missing_fields') return
    if (fieldError(field) || (error === 'password_mismatch' && field === 'next')) setError(null)
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!current || !next || !confirm) {
      setError('missing_fields')
      reveal()
      return
    }
    if (next !== confirm) {
      setError('password_mismatch')
      reveal()
      return
    }
    void submit(() => api.auth.changePassword({ currentPassword: current, newPassword: next }))
  }

  return (
    <form ref={ref} className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {error && <FormError code={error} />}
      <PasswordField
        label={t('auth.changePassword.current')}
        autoComplete="current-password"
        autoFocus
        error={fieldError('current')}
        value={current}
        onChange={(e) => {
          setCurrent(e.target.value)
          clearAbout('current')
        }}
      />
      <PasswordField
        label={t('auth.changePassword.new')}
        hint={t('auth.fields.passwordHint', { min: PASSWORD_MIN_LENGTH })}
        autoComplete="new-password"
        error={fieldError('next')}
        value={next}
        onChange={(e) => {
          setNext(e.target.value)
          clearAbout('next')
        }}
      />
      <PasswordField
        label={t('auth.changePassword.confirm')}
        autoComplete="new-password"
        error={fieldError('confirm')}
        value={confirm}
        onChange={(e) => {
          setConfirm(e.target.value)
          clearAbout('confirm')
        }}
      />
      <SubmitButton pending={pending} label={t('auth.changePassword.submit')} />
    </form>
  )
}

export default ChangePasswordForm
