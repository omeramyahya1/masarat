import { useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MAX_ADDRESS_LENGTH,
  MAX_TIN_LENGTH,
  PASSWORD_MIN_LENGTH,
  type AuthUser
} from '@amd/shared/auth'
import { FormError, PasswordField, SubmitButton, TextField } from '@amd/ui/components/auth/fields'
import VerificationInputs from '@amd/ui/components/company/VerificationInputs'
import {
  EMPTY_VERIFICATION,
  fileProblem,
  type VerificationDraft
} from '@amd/ui/components/company/verification'
import { COMPANY_DOCUMENT_TYPES } from '@amd/shared/companyReview'
import { useAuthSubmit } from '@amd/ui/components/auth/useAuthSubmit'
import { fieldErrorsOf, useRevealErrors } from '@amd/ui/lib/formErrors'
import { api } from '@amd/api-client'

interface SignUpFormProps {
  onAuthenticated: (user: AuthUser) => void
}

const EMPTY_FORM = {
  fullName: '',
  username: '',
  phone: '',
  companyName: '',
  address: '',
  tin: '',
  password: '',
  confirmPassword: ''
}

type FormState = typeof EMPTY_FORM

const REQUIRED: (keyof FormState)[] = [
  'fullName',
  'username',
  'phone',
  'companyName',
  'tin',
  'password',
  'confirmPassword'
]

// The field each error is about
const ERROR_FIELDS = {
  invalid_username: 'username',
  username_taken: 'username',
  invalid_phone: 'phone',
  phone_taken: 'phone',
  weak_password: 'password',
  password_mismatch: 'confirmPassword',
  invalid_tin: 'tin',
  tin_taken: 'tin',
  address_too_long: 'address'
} as const

// Signs up a transport company and its first member, the company admin, with what the government
// checks before the company can bill: its TIN, the applicant's ID and the two documents. Government
// accounts are created by a government admin.
function SignUpForm({ onAuthenticated }: SignUpFormProps): React.JSX.Element {
  const { t } = useTranslation()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [verification, setVerification] = useState<VerificationDraft>(EMPTY_VERIFICATION)
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const { error, pending, setError, submit } = useAuthSubmit(onAuthenticated, reveal)
  const fieldError = fieldErrorsOf(error && t(`auth.errors.${error}`), error, ERROR_FIELDS, {
    required: REQUIRED,
    empty: (field) => !form[field].trim(),
    text: t('common.required')
  })

  const bind = (
    key: keyof FormState
  ): {
    value: string
    error: string | null
    onChange: (e: ChangeEvent<HTMLInputElement>) => void
  } => ({
    value: form[key],
    error: fieldError(key),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setForm({ ...form, [key]: e.target.value })
      // An error about this field goes once it's edited (a missing field clears by itself as it's
      // filled in; a mismatch with either password)
      if (
        error &&
        error !== 'missing_fields' &&
        (fieldError(key) || (error === 'password_mismatch' && key === 'password'))
      ) {
        setError(null)
      }
    }
  })

  // The ID and the documents: missing ones are marked once the member tried to submit
  const missingId = error === 'missing_fields' && !verification.idNumber.trim()
  const fileError = (docType: (typeof COMPANY_DOCUMENT_TYPES)[number]): string | null => {
    const file = verification.files[docType]
    if (!file) return error === 'missing_fields' ? t('common.required') : null
    const problem = fileProblem(file)
    return problem ? t(`auth.errors.${problem}`) : null
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const { idDocument, taxCertificate } = {
      idDocument: verification.files.owner_id,
      taxCertificate: verification.files.tax_certificate
    }
    if (
      !form.fullName.trim() ||
      !form.username.trim() ||
      !form.phone.trim() ||
      !form.companyName.trim() ||
      !form.tin.trim() ||
      !verification.idNumber.trim() ||
      !idDocument ||
      !taxCertificate ||
      !form.password ||
      !form.confirmPassword
    ) {
      setError('missing_fields')
      reveal()
      return
    }
    const problem = fileProblem(idDocument) ?? fileProblem(taxCertificate)
    if (problem) {
      setError(problem)
      reveal()
      return
    }
    if (form.password !== form.confirmPassword) {
      setError('password_mismatch')
      reveal()
      return
    }
    const { fullName, username, phone, companyName, address, tin, password } = form
    void submit(() =>
      api.auth.signUp(
        {
          fullName,
          username,
          phone,
          companyName,
          address,
          tin,
          idType: verification.idType,
          idNumber: verification.idNumber,
          password
        },
        { idDocument, taxCertificate }
      )
    )
  }

  return (
    <form ref={ref} className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {error && <FormError code={error} />}
      <TextField
        label={t('auth.fields.fullName')}
        autoComplete="name"
        autoFocus
        {...bind('fullName')}
      />
      <TextField
        label={t('auth.fields.username')}
        hint={t('auth.fields.usernameHint')}
        autoComplete="username"
        ltr
        {...bind('username')}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('auth.fields.phone')}
          hint={t('auth.fields.phoneHint')}
          type="tel"
          autoComplete="tel"
          ltr
          {...bind('phone')}
        />
        <TextField
          label={t('auth.fields.companyName')}
          autoComplete="organization"
          {...bind('companyName')}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('auth.fields.address')}
          maxLength={MAX_ADDRESS_LENGTH}
          autoComplete="street-address"
          optional
          {...bind('address')}
        />
        <TextField
          label={t('auth.fields.tin')}
          maxLength={MAX_TIN_LENGTH}
          autoComplete="off"
          ltr
          {...bind('tin')}
        />
      </div>
      <fieldset className="flex flex-col gap-3 rounded-lg border border-stone-200 p-4">
        <legend className="px-1 text-sm font-semibold text-stone-800">
          {t('verification.title')}
        </legend>
        <p className="text-xs text-stone-500">{t('verification.signUpHint')}</p>
        <VerificationInputs
          value={verification}
          onChange={(next) => {
            setVerification(next)
            if (error === 'invalid_id_number' || error === 'invalid_document') setError(null)
          }}
          idError={
            missingId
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
      </fieldset>
      <PasswordField
        label={t('auth.fields.password')}
        hint={t('auth.fields.passwordHint', { min: PASSWORD_MIN_LENGTH })}
        autoComplete="new-password"
        {...bind('password')}
      />
      <PasswordField
        label={t('auth.fields.confirmPassword')}
        autoComplete="new-password"
        {...bind('confirmPassword')}
      />
      <SubmitButton pending={pending} label={t('auth.signup.submit')} />
    </form>
  )
}

export default SignUpForm
