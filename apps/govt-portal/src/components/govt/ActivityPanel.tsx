import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Inbox, LoaderCircle, RefreshCw } from 'lucide-react'
import type { CityRecord, FleetErrorCode } from '@masarat/shared/fleet'
import { DEFAULT_PAGE_SIZE, type PageSize } from '@masarat/shared/paging'
import { useFormat } from '@masarat/ui/lib/format'
import { errorCode, queryKeys, unwrap } from '@masarat/ui/lib/query'
import { useSessionState } from '@masarat/ui/lib/useSessionState'
import { FormAlert } from '@masarat/ui/components/form/fields'
import Pagination from '@masarat/ui/components/ui/Pagination'
import { Segmented } from './parts'
import { TripsTable } from './GovtSearch'
import { BillsTable } from './RecentBills'
import { api } from '@masarat/api-client'

type Tab = 'trips' | 'bills'

// The latest trips booked and bills issued across every company, newest first: what agents and
// supervisors follow (the admin has it too). No revenue figures: those are the admin's dashboard.
function ActivityPanel({
  cities,
  onOpenTrip
}: {
  cities: readonly CityRecord[]
  onOpenTrip: (manifestId: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  // Kept for the session, like the other sections' choices
  const [tab, setTab] = useSessionState<Tab>('govt.activity.tab', 'trips')
  const [paging, setPaging] = useSessionState<{ page: number; pageSize: PageSize }>(
    'govt.activity.paging',
    { page: 1, pageSize: DEFAULT_PAGE_SIZE }
  )
  // Each page is cached (lib/query.ts); while the next one loads, the last one stays
  const trips = useQuery({
    queryKey: queryKeys.activity('trips', paging),
    queryFn: () => unwrap(api.govt.activity.trips(paging)),
    placeholderData: keepPreviousData,
    enabled: tab === 'trips'
  })
  const bills = useQuery({
    queryKey: queryKeys.activity('bills', paging),
    queryFn: () => unwrap(api.govt.activity.bills(paging)),
    placeholderData: keepPreviousData,
    enabled: tab === 'bills'
  })
  const list = tab === 'trips' ? trips : bills
  const current = list.data ?? null
  const error = errorCode<FleetErrorCode>(list.error)

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-stone-900">{t('govt.activity.title')}</h2>
          <p className="text-sm text-stone-500">{t('govt.activity.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Segmented
            label={t('govt.activity.title')}
            options={(['trips', 'bills'] as const).map((value) => ({
              value,
              label: t(`govt.activity.tabs.${value}`)
            }))}
            value={tab}
            onChange={(next) => {
              setTab(next)
              setPaging({ ...paging, page: 1 })
            }}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label={t('govt.activity.refresh')}
            title={t('govt.activity.refresh')}
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            <RefreshCw size={16} className={list.isFetching ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error ? (
        <FormAlert message={t(`fleet.errors.${error}`)} />
      ) : !current ? (
        <div className="flex justify-center py-16 text-stone-400">
          <LoaderCircle className="animate-spin" />
        </div>
      ) : current.total === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
          <Inbox size={28} className="text-stone-400" />
          <p className="text-sm text-stone-500">{t(`govt.activity.empty.${tab}`)}</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-stone-500">
            {t(current.more ? 'govt.activity.countMore' : 'govt.activity.count', {
              count: format.number(current.total)
            })}
          </p>
          <div className="card overflow-x-auto">
            {tab === 'trips' ? (
              <TripsTable
                rows={trips.data?.rows ?? []}
                cities={cities}
                onOpenTrip={onOpenTrip}
                booked
              />
            ) : (
              <BillsTable
                bills={bills.data?.rows ?? []}
                issued
                cities={cities}
                onOpenTrip={onOpenTrip}
              />
            )}
          </div>
          <Pagination
            page={current.page}
            pageSize={current.pageSize}
            total={current.total}
            more={current.more}
            onPage={(page) => setPaging({ ...paging, page })}
            onPageSize={(pageSize) => setPaging({ page: 1, pageSize })}
          />
        </>
      )}
    </section>
  )
}

export default ActivityPanel
