import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { UserRound } from 'lucide-react'
import {
  MAX_DRIVER_NAME_LENGTH,
  type DriverRecord,
  type FleetErrorCode
} from '@masarat/shared/fleet'
import { FormAlert, SubmitButton, TextField } from '@masarat/ui/components/form/fields'
import Modal from '@masarat/ui/components/ui/Modal'
import { useMountedRef } from '@masarat/ui/lib/useMountedRef'
import { fieldErrorsOf, isDirty, useRevealErrors } from '@masarat/ui/lib/formErrors'
import { api } from '@masarat/api-client'

interface DriverDialogProps {
  // Editing an existing driver, or adding a new one when omitted
  driver?: DriverRecord
  onClose: () => void
  onSaved: (driver: DriverRecord) => void
}

function DriverDialog({ driver, onClose, onSaved }: DriverDialogProps): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = useId()
  const [name, setName] = useState(driver?.name ?? '')
  const [phone, setPhone] = useState(driver?.phone ?? '')
  const [error, setError] = useState<FleetErrorCode | null>(null)
  const [pending, setPending] = useState(false)
  const mounted = useMountedRef()
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const values = { name, phone }
  // Editing: nothing to save until something changed
  const [initial] = useState(values)
  const changed = !driver || isDirty(initial, values)
  const fieldError = fieldErrorsOf(
    error && t(`fleet.errors.${error}`),
    error,
    { invalid_phone: 'phone', phone_taken: 'phone' },
    {
      required: ['name', 'phone'],
      empty: (field) => !values[field].trim(),
      text: t('common.required')
    }
  )
  const fail = (code: FleetErrorCode): void => {
    setError(code)
    reveal()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    // The trip form opens this dialog through a portal, and React still bubbles events through
    // portals: without this the trip form would submit (and save the trip) too
    event.stopPropagation()
    if (!name.trim() || !phone.trim()) return fail('missing_fields')

    const input = { name: name.trim(), phone: phone.trim() }
    setError(null)
    setPending(true)
    try {
      const result = driver
        ? await api.fleet.updateDriver(driver.id, input)
        : await api.fleet.addDriver(input)
      if (!mounted.current) return
      if (result.ok) onSaved(result.data)
      else fail(result.error)
    } catch {
      if (mounted.current) fail('unknown')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  return (
    <Modal labelledBy={titleId} onClose={onClose} className="max-w-md">
      <form ref={ref} className="flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <UserRound size={20} />
          </div>
          <div>
            <h2 id={titleId} className="text-base font-semibold">
              {driver ? t('drivers.dialog.editTitle') : t('drivers.dialog.addTitle')}
            </h2>
            <p className="text-sm text-stone-500">{t('drivers.dialog.subtitle')}</p>
          </div>
        </div>

        {error && <FormAlert message={t(`fleet.errors.${error}`)} />}

        <TextField
          label={t('drivers.fields.name')}
          value={name}
          error={fieldError('name')}
          maxLength={MAX_DRIVER_NAME_LENGTH}
          autoComplete="off"
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label={t('drivers.fields.phone')}
          hint={t('drivers.fields.phoneHint')}
          type="tel"
          value={phone}
          error={fieldError('phone')}
          maxLength={20}
          autoComplete="off"
          ltr
          onChange={(e) => setPhone(e.target.value)}
        />

        <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <SubmitButton
            pending={pending}
            disabled={!changed}
            className=""
            label={driver ? t('drivers.dialog.save') : t('drivers.dialog.add')}
          />
        </div>
      </form>
    </Modal>
  )
}

export default DriverDialog
