import { useId, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import type { FleetErrorCode } from '@masarat/shared/fleet'
import type { ManifestFeeChange, ManifestFeeInput } from '@masarat/shared/ops'
import { MAX_FEE, TRIP_CATEGORIES, type TripCategory } from '@masarat/shared/tax'
import { api } from '@masarat/api-client'
import { FormAlert, NumberField } from '@masarat/ui/components/form/fields'
import { Card } from '@masarat/ui/components/ui/Card'
import Modal from '@masarat/ui/components/ui/Modal'
import { useFormat } from '@masarat/ui/lib/format'
import { queryKeys, unwrap } from '@masarat/ui/lib/query'
import { useMountedRef } from '@masarat/ui/lib/useMountedRef'
import { PanelHeader, QueryState } from './parts'

const FIELD: Record<TripCategory, 'cargoValue' | 'passengerValue'> = {
  cargo: 'cargoValue',
  passenger: 'passengerValue'
}

// What the form holds per kind of trip: the amount as typed, and whether it's charged at all
type Draft = Record<TripCategory, { amount: string; charged: boolean }>

const draftOf = (fee: ManifestFeeInput): Draft => ({
  cargo: { amount: String(fee.cargoValue ?? ''), charged: fee.cargoValue !== null },
  passenger: { amount: String(fee.passengerValue ?? ''), charged: fee.passengerValue !== null }
})

// The form's values, or null when one isn't a whole amount from 0 to MAX_FEE or nothing is charged
function inputOf(draft: Draft): ManifestFeeInput | null {
  const value = (category: TripCategory): number | null | undefined => {
    const { amount, charged } = draft[category]
    if (!charged) return null
    const n = Number(amount)
    return amount !== '' && Number.isInteger(n) && n >= 0 && n <= MAX_FEE ? n : undefined
  }
  const cargoValue = value('cargo')
  const passengerValue = value('passenger')
  if (cargoValue === undefined || passengerValue === undefined) return null
  if (cargoValue === null && passengerValue === null) return null
  return { cargoValue, passengerValue }
}

// The platform admin sets Masarat's manifest fee, per kind of trip, after a confirmation; every
// change is listed below it. The government sees the fee read-only.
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
    cargoValue: fee.cargoValue,
    passengerValue: fee.passengerValue
  }
  const amount = (value: number | null): string =>
    value === null ? t('ops.fee.notCharged') : format.currency(value)

  const review = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const input = inputOf(form)
    if (!input) {
      setNotice({ tone: 'error', message: t('ops.fee.invalid') })
      return
    }
    if (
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

  const changeText = (change: ManifestFeeChange, value: string | null): string => {
    if (change.field === 'active') return value === 'true' ? t('ops.fee.on') : t('ops.fee.offValue')
    if (change.field === 'cargoValue' || change.field === 'passengerValue')
      return amount(value === null ? null : Number(value))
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
              {amount(current[FIELD[category]])}
            </span>
          </div>
        ))}
      </div>

      <form className="card flex flex-col gap-5 p-5" onSubmit={review} noValidate>
        <div className="grid gap-6 md:grid-cols-2">
          {TRIP_CATEGORIES.map((category) => (
            <fieldset key={category} className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-semibold text-stone-800">
                {t(`ops.fee.${category}`)}
              </legend>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={form[category].charged}
                  onChange={(e) =>
                    setDraft({
                      ...form,
                      [category]: { ...form[category], charged: e.target.checked }
                    })
                  }
                />
                {t('ops.fee.charge', { kind: t(`ops.fee.${category}`) })}
              </label>
              {form[category].charged && (
                <NumberField
                  label={t('ops.fee.amount')}
                  value={form[category].amount}
                  maxDigits={7}
                  suffix={t('govt.taxes.feeUnit')}
                  onValueChange={(next) =>
                    setDraft({ ...form, [category]: { ...form[category], amount: next } })
                  }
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
                          <bdi>{changeText(change, change.oldValue)}</bdi>
                          <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                          <bdi className="font-medium text-stone-900">
                            {changeText(change, change.newValue)}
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
            {TRIP_CATEGORIES.map((category) => (
              <div key={category} className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-stone-600">{t(`ops.fee.${category}`)}</dt>
                <dd className="inline-flex items-center gap-1.5 tabular-nums">
                  <bdi>{amount(current[FIELD[category]])}</bdi>
                  <ArrowRight size={14} className="text-stone-400 rtl:-scale-x-100" />
                  <bdi className="font-semibold text-stone-900">
                    {amount(confirming[FIELD[category]])}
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
