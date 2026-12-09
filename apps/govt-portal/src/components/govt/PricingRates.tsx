import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, LoaderCircle, Pencil } from 'lucide-react'
import type { FleetErrorCode } from '@amd/shared/fleet'
import {
  MAX_PER_QUANTITY,
  MAX_RATE_PER_KM,
  PASSENGER_RATE_CODE,
  isPricingRateInput,
  type PricingCode,
  type PricingRateRecord,
  type PricingView
} from '@amd/shared/tax'
import { api } from '@amd/api-client'
import { FormAlert, NumberField } from '@amd/ui/components/form/fields'
import { Card } from '@amd/ui/components/ui/Card'
import Modal from '@amd/ui/components/ui/Modal'
import { useFormat } from '@amd/ui/lib/format'
import { isDirty, useRevealErrors } from '@amd/ui/lib/formErrors'
import { errorCode, queryClient, queryKeys, unwrap } from '@amd/ui/lib/query'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'

// A cargo type's or the ticket's name
const nameKey = (code: PricingCode): string =>
  code === PASSENGER_RATE_CODE ? 'cargoTypes.passengers' : `cargoTypes.${code}`

// Changes one rate: SDG per km, and (cargo only) per how many tons or liters
function RateDialog({
  rate,
  onClose,
  onSaved
}: {
  rate: PricingRateRecord
  onClose: () => void
  onSaved: (view: PricingView) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = useId()
  const mounted = useMountedRef()
  const { ref, reveal } = useRevealErrors<HTMLFormElement>()
  const isTicket = rate.code === PASSENGER_RATE_CODE
  const [draft, setDraft] = useState({
    ratePerKm: String(rate.ratePerKm),
    perQuantity: String(rate.perQuantity)
  })
  const [initial] = useState(draft)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<FleetErrorCode | null>(null)
  const input = { ratePerKm: Number(draft.ratePerKm), perQuantity: Number(draft.perQuantity) }
  const valid =
    draft.ratePerKm !== '' && draft.perQuantity !== '' && isPricingRateInput(rate.code, input)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!valid) {
      setError('invalid_rate')
      reveal()
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await api.govt.updatePricingRate(rate.code, input)
      if (result.ok) return onSaved(result.data)
      if (mounted.current) {
        setError(result.error as FleetErrorCode)
        reveal()
      }
    } catch {
      if (mounted.current) setError('unknown')
    }
    if (mounted.current) setPending(false)
  }

  return (
    <Modal labelledBy={titleId} onClose={() => !pending && onClose()}>
      <h2 id={titleId} className="mb-1 text-lg font-semibold">
        {t('govt.pricing.form.title')}
      </h2>
      <p className="mb-4 text-sm text-stone-500">{t(nameKey(rate.code))}</p>
      <form ref={ref} className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        {error && <FormAlert message={t(`fleet.errors.${error}`)} />}
        <NumberField
          label={t('govt.pricing.form.rate')}
          hint={t('govt.pricing.form.rateHint', {
            max: MAX_RATE_PER_KM.toLocaleString('en-US')
          })}
          value={draft.ratePerKm}
          maxDigits={7}
          suffix={t('govt.taxes.feeUnit')}
          invalid={error === 'invalid_rate'}
          autoFocus
          onValueChange={(ratePerKm) => setDraft((current) => ({ ...current, ratePerKm }))}
        />
        {/* A ticket is always per seat */}
        {!isTicket && (
          <NumberField
            label={t('govt.pricing.form.per')}
            hint={t('govt.pricing.form.perHint', {
              unit: t(`units.name.${rate.unit}`),
              max: MAX_PER_QUANTITY.toLocaleString('en-US')
            })}
            value={draft.perQuantity}
            maxDigits={6}
            suffix={t(`units.name.${rate.unit}`)}
            invalid={error === 'invalid_rate'}
            onValueChange={(perQuantity) => setDraft((current) => ({ ...current, perQuantity }))}
          />
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={pending || !isDirty(initial, draft)}
          >
            {pending && <LoaderCircle size={16} className="animate-spin" />}
            {t('govt.taxes.save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// The pricing rates the trip cost comes from (government admins, in Taxes and fees): a rate per km
// for each cargo type per its tons or liters, and per seat for a ticket. Every change is logged.
function PricingRates(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const query = useQuery({ queryKey: queryKeys.pricing, queryFn: () => unwrap(api.govt.pricing()) })
  const [editing, setEditing] = useState<PricingRateRecord | null>(null)
  const [saved, setSaved] = useState(false)
  const view = query.data
  const error = errorCode<FleetErrorCode>(query.error)

  if (!view) {
    return error ? (
      <FormAlert message={t(`fleet.errors.${error}`)} />
    ) : (
      <div className="flex justify-center py-8 text-stone-400">
        <LoaderCircle className="animate-spin" />
      </div>
    )
  }

  const per = (rate: Pick<PricingRateRecord, 'unit' | 'perQuantity'>, quantity: number): string =>
    format.quantity(quantity, rate.unit)

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold text-stone-900">{t('govt.pricing.title')}</h2>
        <p className="max-w-2xl text-sm text-stone-500">{t('govt.pricing.subtitle')}</p>
      </div>

      {saved && <FormAlert tone="success" message={t('govt.pricing.saved')} />}

      <div className="card overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('govt.pricing.columns.type')}</th>
              <th>{t('govt.pricing.columns.rate')}</th>
              <th className="w-0">
                <span className="sr-only">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rates.map((rate) => (
              <tr key={rate.code}>
                <td className="font-medium text-stone-900">{t(nameKey(rate.code))}</td>
                <td className="whitespace-nowrap tabular-nums">
                  {rate.code === PASSENGER_RATE_CODE
                    ? t('govt.pricing.ticketRateText', { amount: format.currency(rate.ratePerKm) })
                    : t('govt.pricing.rateText', {
                        amount: format.currency(rate.ratePerKm),
                        per: per(rate, rate.perQuantity)
                      })}
                </td>
                <td>
                  <button
                    type="button"
                    className="icon-btn"
                    title={t('govt.pricing.edit')}
                    aria-label={t('govt.pricing.editName', { name: t(nameKey(rate.code)) })}
                    onClick={() => {
                      setSaved(false)
                      setEditing(rate)
                    }}
                  >
                    <Pencil size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Card title={t('govt.pricing.history.title')}>
        {view.history.length === 0 ? (
          <p className="py-6 text-center text-sm text-stone-500">
            {t('govt.pricing.history.empty')}
          </p>
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('govt.pricing.history.date')}</th>
                  <th>{t('govt.pricing.history.by')}</th>
                  <th>{t('govt.pricing.columns.type')}</th>
                  <th>{t('govt.pricing.history.change')}</th>
                </tr>
              </thead>
              <tbody>
                {view.history.map((change) => {
                  const rate = view.rates.find((r) => r.code === change.code)
                  const text = (value: number): string =>
                    change.field === 'ratePerKm'
                      ? format.currency(value)
                      : rate
                        ? per(rate, value)
                        : format.number(value)
                  return (
                    <tr key={`${change.changedAt}-${change.code}-${change.field}`}>
                      <td className="whitespace-nowrap">{format.dateTime(change.changedAt)}</td>
                      <td>
                        <bdi>{change.changedBy}</bdi>
                      </td>
                      <td>
                        {t(nameKey(change.code))}
                        <div className="text-xs text-stone-500">
                          {t(`govt.pricing.fields.${change.field}`)}
                        </div>
                      </td>
                      <td className="tabular-nums">
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <bdi>{text(change.oldValue)}</bdi>
                          <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                          <bdi className="font-medium text-stone-900">{text(change.newValue)}</bdi>
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <RateDialog
          rate={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            // The company portal's trip form reads the rates with its reference data, which it
            // refreshes within a minute (lib/query.ts); its drafts are repriced when saved
            queryClient.setQueryData(queryKeys.pricing, next)
            setEditing(null)
            setSaved(true)
          }}
        />
      )}
    </section>
  )
}

export default PricingRates
