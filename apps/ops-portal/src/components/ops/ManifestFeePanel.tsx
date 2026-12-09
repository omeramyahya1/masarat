import { useId, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import type { FleetErrorCode } from '@amd/shared/fleet'
import type { ManifestFeeChange, ManifestFeeInput } from '@amd/shared/ops'
import {
  CHARGE_KINDS,
  TRIP_CATEGORIES,
  chargeValueText,
  parseChargeValue,
  type ChargeKind,
  type TripCategory
} from '@amd/shared/tax'
import { api } from '@amd/api-client'
import { FormAlert, NumberField } from '@amd/ui/components/form/fields'
import { Card } from '@amd/ui/components/ui/Card'
import { Segmented } from '@amd/ui/components/ui/Segmented'
import Modal from '@amd/ui/components/ui/Modal'
import { useFormat } from '@amd/ui/lib/format'
import { queryKeys, unwrap } from '@amd/ui/lib/query'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'
import { PanelHeader, QueryState } from './parts'

const FIELD: Record<TripCategory, 'cargoValue' | 'passengerValue'> = {
  cargo: 'cargoValue',
  passenger: 'passengerValue'
}

// What the form holds: the fee's kind, and per kind of trip the value as typed (a percentage or
// an amount) and whether it's charged at all
interface Draft {
  kind: ChargeKind
  values: Record<TripCategory, { text: string; charged: boolean }>
}

const draftOf = (fee: ManifestFeeInput): Draft => ({
  kind: fee.kind,
  values: {
    cargo: { text: chargeValueText(fee.kind, fee.cargoValue), charged: fee.cargoValue !== null },
    passenger: {
      text: chargeValueText(fee.kind, fee.passengerValue),
      charged: fee.passengerValue !== null
    }
  }
})

// The form's values, or null when one isn't in range for the kind or nothing is charged
function inputOf(draft: Draft): ManifestFeeInput | null {
  const value = (category: TripCategory): number | null | undefined => {
    const { text, charged } = draft.values[category]
    if (!charged) return null
    return parseChargeValue(draft.kind, text) ?? undefined
  }
  const cargoValue = value('cargo')
  const passengerValue = value('passenger')
  if (cargoValue === undefined || passengerValue === undefined) return null
  if (cargoValue === null && passengerValue === null) return null
  return { kind: draft.kind, cargoValue, passengerValue }
}

// The platform admin sets AMD's manifest fee, a percentage of the trip cost or a fixed amount,
// per kind of trip, after a confirmation; every change is listed below it. The government sees
// the fee read-only.
function ManifestFeePanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const queryClient = useQueryClient()
  const mounted = useMountedRef()
  const titleId = useId()
  const query = useQuery({
    queryKey: queryKeys.manifestFee,
    queryFn: () => unwrap(api.ops.manifestFee())
  })
  const view = query.data
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirming, setConfirming] = useState<ManifestFeeInput | null>(null)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; message: string } | null>(null)

  if (!view) return <QueryState error={query.isError} />
  const fee = view.fee
  const form = draft ?? draftOf(fee)
  const current: ManifestFeeInput = {
    kind: fee.kind,
    cargoValue: fee.cargoValue,
    passengerValue: fee.passengerValue
  }
  const amount = (kind: ChargeKind, value: number | null): string =>
    value === null ? t('ops.fee.notCharged') : format.chargeValue(kind, value)
  const setValue = (category: TripCategory, next: Partial<Draft['values'][TripCategory]>): void =>
    setDraft({
      ...form,
      values: { ...form.values, [category]: { ...form.values[category], ...next } }
    })

  const review = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const input = inputOf(form)
    if (!input) {
      setNotice({
        tone: 'error',
        message: t(form.kind === 'percent' ? 'ops.fee.invalidPercent' : 'ops.fee.invalid')
      })
      return
    }
    if (
      input.kind === current.kind &&
      input.cargoValue === current.cargoValue &&
      input.passengerValue === current.passengerValue &&
      fee.active
    ) {
      setNotice({ tone: 'error', message: t('ops.fee.unchanged') })
      return
    }
    setNotice(null)
    setConfirming(input)
  }

  const save = async (): Promise<void> => {
    if (!confirming) return
    setPending(true)
    try {
      const result = await api.ops.updateManifestFee(confirming)
      if (!mounted.current) return
      if (result.ok) {
        // A read started before the save mustn't land after it with the old fee
        await queryClient.cancelQueries({ queryKey: queryKeys.manifestFee })
        queryClient.setQueryData(queryKeys.manifestFee, result.data)
        setDraft(null)
        setNotice({ tone: 'success', message: t('ops.fee.saved') })
      } else {
        setNotice({
          tone: 'error',
          message: t(`fleet.errors.${result.error as FleetErrorCode}`)
        })
      }
      setConfirming(null)
    } catch {
      // Closed, so the message shows; the draft is kept for another try
      if (mounted.current) {
        setNotice({ tone: 'error', message: t('fleet.errors.unknown') })
        setConfirming(null)
      }
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  const changeText = (
    change: ManifestFeeChange,
    value: string | null,
    kind: ChargeKind | null
  ): string => {
    if (change.field === 'active') return value === 'true' ? t('ops.fee.on') : t('ops.fee.offValue')
    if (change.field === 'kind')
      return value === null ? '—' : t(`govt.taxes.kinds.${value as ChargeKind}`)
    if (change.field === 'cargoValue' || change.field === 'passengerValue')
      // Each value in the kind it was logged in (null on rows from before the kind could change)
      return amount(kind ?? fee.kind, value === null ? null : Number(value))
    return value ?? '—'
  }

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.fee.title')} subtitle={t('ops.fee.subtitle')} />

      {notice && <FormAlert tone={notice.tone} message={notice.message} />}
      {!fee.active && <FormAlert message={t('ops.fee.off')} />}

      <div className="grid gap-4 md:grid-cols-2">
        {TRIP_CATEGORIES.map((category) => (
          <div key={category} className="card flex flex-col gap-1 p-5">
            <span className="text-sm text-stone-500">{t(`ops.fee.${category}`)}</span>
            <span className="text-2xl font-semibold text-stone-900 tabular-nums">
              {amount(current.kind, current[FIELD[category]])}
            </span>
            <span className="text-xs text-stone-500">{t(`govt.taxes.kinds.${current.kind}`)}</span>
          </div>
        ))}
      </div>

      <form className="card flex flex-col gap-5 p-5" onSubmit={review} noValidate>
        <div className="flex flex-col items-start gap-2">
          <span className="text-sm font-semibold text-stone-800">{t('ops.fee.kind')}</span>
          <Segmented
            label={t('ops.fee.kind')}
            options={CHARGE_KINDS.map((kind) => ({
              value: kind,
              label: t(`govt.taxes.kinds.${kind}`)
            }))}
            value={form.kind}
            // The typed values mean something else in the other kind: start them over
            onChange={(kind) =>
              kind !== form.kind &&
              setDraft({
                kind,
                values: {
                  cargo: { ...form.values.cargo, text: '' },
                  passenger: { ...form.values.passenger, text: '' }
                }
              })
            }
          />
          <p className="text-xs text-stone-500">{t(`ops.fee.kindHint.${form.kind}`)}</p>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          {TRIP_CATEGORIES.map((category) => (
            <fieldset key={category} className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-semibold text-stone-800">
                {t(`ops.fee.${category}`)}
              </legend>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={form.values[category].charged}
                  onChange={(e) => setValue(category, { charged: e.target.checked })}
                />
                {t('ops.fee.charge', { kind: t(`ops.fee.${category}`) })}
              </label>
              {form.values[category].charged && (
                <NumberField
                  key={form.kind}
                  label={t(form.kind === 'percent' ? 'ops.fee.rate' : 'ops.fee.amount')}
                  value={form.values[category].text}
                  allowDecimal={form.kind === 'percent'}
                  maxDigits={form.kind === 'percent' ? 5 : 7}
                  suffix={form.kind === 'percent' ? '%' : t('govt.taxes.feeUnit')}
                  onValueChange={(next) => setValue(category, { text: next })}
                />
              )}
            </fieldset>
          ))}
        </div>
        <div>
          <button type="submit" className="btn btn-primary">
            {t('ops.fee.save')}
          </button>
        </div>
      </form>

      <Card title={t('ops.fee.history.title')}>
        {view.history.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-500">{t('ops.fee.history.empty')}</p>
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('ops.fee.history.date')}</th>
                  <th>{t('ops.fee.history.by')}</th>
                  <th>{t('ops.fee.history.field')}</th>
                  <th>{t('ops.fee.history.change')}</th>
                </tr>
              </thead>
              <tbody>
                {view.history.map((change, index) => (
                  <tr key={`${change.changedAt}-${change.field}-${index}`}>
                    <td className="whitespace-nowrap">{format.dateTime(change.changedAt)}</td>
                    <td>
                      <bdi>{change.changedBy}</bdi>
                      <div className="text-xs text-stone-500">
                        {change.changedByKind === 'ops'
                          ? t('ops.fee.history.platform')
                          : t('ops.fee.history.govt')}
                      </div>
                    </td>
                    <td>{t(`ops.fee.fields.${change.field}`)}</td>
                    <td className="tabular-nums">
                      {change.field === 'created' ? (
                        '—'
                      ) : (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <bdi>{changeText(change, change.oldValue, change.oldValueKind)}</bdi>
                          <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                          <bdi className="font-medium text-stone-900">
                            {changeText(change, change.newValue, change.newValueKind)}
                          </bdi>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {confirming && (
        <Modal labelledBy={titleId} onClose={() => !pending && setConfirming(null)}>
          <h2 id={titleId} className="mb-2 text-lg font-semibold text-stone-900">
            {t('ops.fee.confirm.title')}
          </h2>
          <p className="mb-4 text-sm text-stone-600">{t('ops.fee.confirm.body')}</p>
          <dl className="mb-6 flex flex-col gap-2 text-sm">
            {confirming.kind !== current.kind && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-stone-600">{t('ops.fee.kind')}</dt>
                <dd className="inline-flex items-center gap-1.5">
                  <bdi>{t(`govt.taxes.kinds.${current.kind}`)}</bdi>
                  <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                  <bdi className="font-semibold text-stone-900">
                    {t(`govt.taxes.kinds.${confirming.kind}`)}
                  </bdi>
                </dd>
              </div>
            )}
            {TRIP_CATEGORIES.map((category) => (
              <div key={category} className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-stone-600">{t(`ops.fee.${category}`)}</dt>
                <dd className="inline-flex items-center gap-1.5 tabular-nums">
                  <bdi>{amount(current.kind, current[FIELD[category]])}</bdi>
                  <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                  <bdi className="font-semibold text-stone-900">
                    {amount(confirming.kind, confirming[FIELD[category]])}
                  </bdi>
                </dd>
              </div>
            ))}
          </dl>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => setConfirming(null)}
            >
              {t('ops.fee.confirm.back')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending}
              onClick={() => void save()}
            >
              {t('ops.fee.confirm.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default ManifestFeePanel
