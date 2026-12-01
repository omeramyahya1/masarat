import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import { MANIFEST_STATUSES } from '@masarat/shared/fleet'
import type { OpsPeriod, OpsReference, OpsTripLevel } from '@masarat/shared/ops'
import { api } from '@masarat/api-client'
import { Card } from '@masarat/ui/components/ui/Card'
import { FormAlert } from '@masarat/ui/components/form/fields'
import { Segmented } from '@masarat/ui/components/ui/Segmented'
import { useFormat } from '@masarat/ui/lib/format'
import { queryKeys, unwrap } from '@masarat/ui/lib/query'
import { useSessionState } from '@masarat/ui/lib/useSessionState'
import TripsMap, { type MapDirection } from '../map/TripsMap'
import { PanelHeader, PeriodToggle, QueryState, RangeLabel, RefreshButton } from './parts'

// The busiest routes listed; the map shows every place
const TABLE_ROWS = 100

// Every trip booked in the period, from and to each city or state: a map and a table by route and
// status (from the nightly aggregates and today's trips)
function TripsPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const [period, setPeriod] = useSessionState<OpsPeriod>('ops.trips.period', 'month')
  const [level, setLevel] = useSessionState<OpsTripLevel>('ops.trips.level', 'state')
  const [direction, setDirection] = useSessionState<MapDirection>('ops.trips.direction', 'both')
  const reference = useQuery({
    queryKey: queryKeys.opsReference,
    queryFn: () => unwrap(api.ops.reference()),
    staleTime: Infinity
  })
  const query = useQuery({
    queryKey: queryKeys.opsTrips(period, level),
    queryFn: () => unwrap(api.ops.trips(period, level))
  })
  const data = query.data

  // A place's name, in the current language
  const nameOf = (ref: OpsReference, id: number): string => {
    if (level === 'state') {
      const state = ref.states.find((s) => s.id === id)
      return state ? (format.isArabic ? state.nameAr : state.name) : '—'
    }
    return format.city(ref.cities.find((c) => c.id === id))
  }
  // Only the statuses that occur, in their usual order
  const statuses = data
    ? MANIFEST_STATUSES.filter((s) => data.rows.some((row) => (row.byStatus[s] ?? 0) > 0))
    : []

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.trips.title')} subtitle={t('ops.trips.subtitle')}>
        <PeriodToggle value={period} onChange={setPeriod} />
        <Segmented
          label={t('ops.trips.level.label')}
          options={(['state', 'city'] as const).map((value) => ({
            value,
            label: t(`ops.trips.level.${value}`)
          }))}
          value={level}
          onChange={setLevel}
        />
        <RefreshButton
          pending={query.isFetching || reference.isFetching}
          onClick={() => {
            void query.refetch()
            // The places too, if they failed to load
            if (reference.isError) void reference.refetch()
          }}
        />
      </PanelHeader>

      {!data || !reference.data ? (
        <QueryState error={query.isError || reference.isError} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RangeLabel range={data.range} />
            {data.historyBehind && <FormAlert message={t('ops.historyBehind')} />}
            <p className="text-sm font-medium text-stone-700">
              {t('ops.trips.total', { value: format.number(data.total) })}
            </p>
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <Card
              title={t('ops.trips.map.title')}
              action={
                <Segmented
                  label={t('ops.trips.direction.label')}
                  options={(['both', 'outgoing', 'incoming'] as const).map((value) => ({
                    value,
                    label: t(`ops.trips.direction.${value}`)
                  }))}
                  value={direction}
                  onChange={setDirection}
                />
              }
            >
              <TripsMap trips={data} reference={reference.data} direction={direction} />
            </Card>

            <Card title={t('ops.trips.table.title')}>
              {data.rows.length === 0 ? (
                <p className="py-8 text-center text-sm text-stone-500">{t('ops.trips.empty')}</p>
              ) : (
                <>
                  <div className="-mx-5 max-h-[36rem] overflow-auto">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{t('ops.trips.table.route')}</th>
                          <th className="text-end">{t('ops.trips.table.total')}</th>
                          {statuses.map((status) => (
                            <th key={status} className="text-end">
                              {t(`statuses.${status}`)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.rows.slice(0, TABLE_ROWS).map((row) => (
                          <tr key={`${row.originId}-${row.destinationId}`}>
                            <td>
                              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                {nameOf(reference.data, row.originId)}
                                <ArrowRight
                                  size={14}
                                  className="shrink-0 text-stone-400 rtl:-scale-x-100"
                                />
                                {nameOf(reference.data, row.destinationId)}
                              </span>
                            </td>
                            <td className="text-end font-medium tabular-nums">
                              {format.number(row.total)}
                            </td>
                            {statuses.map((status) => (
                              <td key={status} className="text-end tabular-nums text-stone-600">
                                {format.number(row.byStatus[status] ?? 0)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {data.rows.length > TABLE_ROWS && (
                    <p className="text-xs text-stone-500">
                      {t('ops.trips.table.more', {
                        shown: format.number(TABLE_ROWS),
                        total: format.number(data.rows.length)
                      })}
                    </p>
                  )}
                </>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

export default TripsPanel
