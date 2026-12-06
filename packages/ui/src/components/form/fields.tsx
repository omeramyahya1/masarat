import {
  useId,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type SelectHTMLAttributes
} from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, Eye, EyeOff, LoaderCircle } from 'lucide-react'
import { toArabicDigits, toWesternDigits } from '../../lib/format'

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string
  hint?: string
  // What's wrong with the value: the field turns red and the message replaces the hint
  error?: string | null
  optional?: boolean
  // Latin-only values (usernames, phone numbers): typed left-to-right, but still aligned with
  // the rest of the form in Arabic
  ltr?: boolean
}

export function FieldLabel({
  htmlFor,
  label,
  optional
}: {
  htmlFor: string
  label: string
  optional?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <label htmlFor={htmlFor} className="label">
      {label}
      {optional && (
        <span className="ms-1 font-normal text-stone-400">{t('auth.fields.optional')}</span>
      )}
    </label>
  )
}

// The message under a field that needs fixing. Its id goes in the input's aria-describedby.
export function FieldError({
  id,
  message
}: {
  id?: string
  message: string | null | undefined
}): React.JSX.Element | null {
  if (!message) return null
  return (
    <p id={id} className="field-error">
      <CircleAlert size={14} className="mt-px shrink-0" aria-hidden />
      <span>{message}</span>
    </p>
  )
}

// The hint, or the error in its place, with the attributes the input needs to announce it
function useFieldMessage(
  hint: string | undefined,
  error: string | null | undefined
): {
  inputProps: { 'aria-invalid'?: true; 'aria-describedby'?: string }
  message: React.JSX.Element | null
} {
  const messageId = useId()
  if (error) {
    return {
      inputProps: { 'aria-invalid': true, 'aria-describedby': messageId },
      message: <FieldError id={messageId} message={error} />
    }
  }
  return {
    inputProps: hint ? { 'aria-describedby': messageId } : {},
    message: hint ? (
      <p id={messageId} className="field-hint">
        {hint}
      </p>
    ) : null
  }
}

export function TextField({
  label,
  hint,
  error,
  optional,
  ltr,
  ...inputProps
}: FieldProps): React.JSX.Element {
  const id = useId()
  const field = useFieldMessage(hint, error)
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} label={label} optional={optional} />
      <input
        id={id}
        className={ltr ? 'input rtl:text-right' : 'input'}
        dir={ltr ? 'ltr' : undefined}
        {...field.inputProps}
        {...inputProps}
      />
      {field.message}
    </div>
  )
}

export function PasswordField({
  label,
  hint,
  error,
  ...inputProps
}: FieldProps): React.JSX.Element {
  const { t } = useTranslation()
  const id = useId()
  const field = useFieldMessage(hint, error)
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} label={label} />
      <div className="relative">
        <input
          id={id}
          className="input pe-10"
          type={visible ? 'text' : 'password'}
          {...field.inputProps}
          {...inputProps}
        />
        <button
          type="button"
          className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-stone-400 hover:text-stone-700"
          aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')}
          onClick={() => setVisible((v) => !v)}
        >
          <Icon size={18} />
        </button>
      </div>
      {field.message}
    </div>
  )
}

interface NumberFieldProps {
  label?: string
  hint?: string
  // Red without a message of its own (the hint explains it)
  invalid?: boolean
  // Red, with this message instead of the hint
  error?: string | null
  // The id of a message shown elsewhere about this field (a row's error under its label)
  describedBy?: string
  // Western digits ("12.5"), which is also how they're shown
  value: string
  onValueChange: (value: string) => void
  allowDecimal?: boolean
  maxDigits?: number
  // Unit shown inside the input's end edge (e.g. "tons")
  suffix?: string
  id?: string
  ariaLabel?: string
  placeholder?: string
  autoFocus?: boolean
  // Show Eastern Arabic digits while the UI is in Arabic (plates only; other numbers stay Western)
  arabicDigits?: boolean
}

export function NumberField({
  label,
  hint,
  invalid,
  error,
  describedBy,
  value,
  onValueChange,
  allowDecimal,
  maxDigits,
  suffix,
  id: idProp,
  ariaLabel,
  placeholder,
  autoFocus,
  arabicDigits
}: NumberFieldProps): React.JSX.Element {
  const { i18n } = useTranslation()
  const generatedId = useId()
  const id = idProp ?? generatedId
  const showArabic = arabicDigits && i18n.language === 'ar'
  const pattern = allowDecimal ? /^\d*\.?\d{0,2}$/ : /^\d*$/
  const field = useFieldMessage(hint, error)
  const red = invalid || Boolean(error)

  const handleChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const next = toWesternDigits(e.target.value.trim())
    if (!pattern.test(next)) return
    if (maxDigits && next.replace('.', '').length > maxDigits) return
    onValueChange(next)
  }

  return (
    <div className="flex flex-col gap-1.5">
      {label && <FieldLabel htmlFor={id} label={label} />}
      <div className="relative">
        <input
          id={id}
          className={`input tabular-nums ${suffix ? 'pe-14' : ''} ${red ? 'input-invalid' : ''}`}
          inputMode={allowDecimal ? 'decimal' : 'numeric'}
          autoComplete="off"
          aria-label={ariaLabel}
          {...field.inputProps}
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          aria-invalid={red || undefined}
          value={showArabic ? toArabicDigits(value) : value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={handleChange}
        />
        {suffix && (
          <span className="pointer-events-none absolute inset-y-0 end-0 flex items-center pe-3 text-sm text-stone-500">
            {suffix}
          </span>
        )}
      </div>
      {invalid && !error && hint ? (
        <p className="field-hint text-red-700">{hint}</p>
      ) : (
        field.message
      )}
    </div>
  )
}

export interface SelectOption {
  value: string
  label: string
}

interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  label: string
  hint?: string
  error?: string | null
  options: SelectOption[]
  // Shown as a disabled first option while nothing is selected
  placeholder?: string
}

export function SelectField({
  label,
  hint,
  error,
  options,
  placeholder,
  value,
  ...selectProps
}: SelectFieldProps): React.JSX.Element {
  const id = useId()
  const field = useFieldMessage(hint, error)
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} label={label} />
      <select id={id} className="input" value={value} {...field.inputProps} {...selectProps}>
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {field.message}
    </div>
  )
}

export function FormAlert({
  message,
  tone = 'error'
}: {
  message: string
  tone?: 'error' | 'success'
}): React.JSX.Element {
  const Icon = tone === 'error' ? CircleAlert : CircleCheck
  return (
    <div className={tone === 'error' ? 'alert-error' : 'alert-success'} role="alert">
      <Icon size={16} className="mt-0.5 shrink-0" />
      <span>{message}</span>
    </div>
  )
}

export function SubmitButton({
  pending,
  label,
  className = 'w-full',
  disabled = false
}: {
  pending: boolean
  label: string
  className?: string
  // Nothing to save yet (no change since it was loaded)
  disabled?: boolean
}): React.JSX.Element {
  return (
    <button type="submit" className={`btn btn-primary ${className}`} disabled={pending || disabled}>
      {pending && <LoaderCircle size={16} className="animate-spin" />}
      {label}
    </button>
  )
}
