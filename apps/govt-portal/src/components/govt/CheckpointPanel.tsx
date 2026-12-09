import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, ScanLine, Search } from 'lucide-react'
import type { TripDetails } from '@amd/shared/billing'
import type { FleetErrorCode } from '@amd/shared/fleet'
import { api } from '@amd/api-client'
import { FormAlert, TextField } from '@amd/ui/components/form/fields'
import OnlineDocuments from '@amd/ui/components/trips/OnlineDocuments'
import { useGovtReference } from '@amd/ui/lib/queries'
import { useFormat } from '@amd/ui/lib/format'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'

// Government portal → Checkpoint (checkpoint officers): a manifest's receipt and full manifest
// online, by its number, when its QR code can't be scanned (scanning it while signed in opens the
// same on the verify page)
function CheckpointPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const mounted = useMountedRef()
  const referenceQuery = useGovtReference()
  const reference = referenceQuery.data ?? null
  const [number, setNumber] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<FleetErrorCode | null>(null)
  const [details, setDetails] = useState<TripDetails | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!number.trim()) return
    setPending(true)
    setError(null)
    setDetails(null)
    try {
      const result = await api.govt.checkpoint.byNumber(number)
      if (!mounted.current) return
      if (result.ok) setDetails(result.data)
      else setError(result.error)
    } catch {
      if (mounted.current) setError('unknown')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  const status = details?.trip.status
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold text-stone-900">{t('checkpoint.title')}</h2>
        <p className="max-w-2xl text-sm text-stone-500">{t('checkpoint.subtitle')}</p>
      </div>
      <form className="card flex flex-wrap items-end gap-3 p-5" onSubmit={handleSubmit} noValidate>
        <div className="min-w-60 flex-1">
          <TextField
            label={t('checkpoint.number')}
            hint={t('checkpoint.numberHint')}
            ltr
            autoComplete="off"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary mb-6" disabled={pending}>
          {pending ? <LoaderCircle size={16} className="animate-spin" /> : <Search size={16} />}
          {t('checkpoint.open')}
        </button>
      </form>

      {error && (
        <FormAlert
          message={
            error === 'manifest_not_found' ? t('checkpoint.notFound') : t(`fleet.errors.${error}`)
          }
        />
      )}
      {!details && !error && (
        <p className="flex items-center gap-2 text-sm text-stone-500">
          <ScanLine size={16} className="shrink-0" />
          {t('checkpoint.scanHint')}
        </p>
      )}
      {details &&
        !reference &&
        (referenceQuery.isError ? (
          <FormAlert message={t('fleet.errors.unknown')} />
        ) : (
          <div className="flex justify-center py-10 text-stone-400">
            <LoaderCircle className="animate-spin" />
          </div>
        ))}
      {details && reference && (
        <>
          <div
            className={`rounded-lg border px-4 py-3 text-sm ${
              status === 'revoked'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-brand-100 bg-brand-50 text-brand-900'
            }`}
          >
            <span className="font-semibold">{t(`statuses.${status}`)}</span>
            {details.certificate && (
              <span>
                {' · '}
                {t('checkpoint.validUntil', {
                  date: format.dateTime(details.certificate.validUntil)
                })}
              </span>
            )}
            {details.trip.driverName && (
              <span>
                {' · '}
                {t('site.verify.driver')}: <bdi>{details.trip.driverName}</bdi>
              </span>
            )}
          </div>
          <OnlineDocuments details={details} reference={reference} />
        </>
      )}
    </section>
  )
}

export default CheckpointPanel
