import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Banknote, Building2, Landmark, Percent, Truck } from 'lucide-react'
import type { OpsPeriod } from '@masarat/shared/ops'
import { api } from '@masarat/api-client'
import BarList from '@masarat/ui/components/ui/BarList'
import { Card } from '@masarat/ui/components/ui/Card'
import KpiCard from '@masarat/ui/components/ui/KpiCard'
import { FormAlert } from '@masarat/ui/components/form/fields'
import { useFormat } from '@masarat/ui/lib/format'
import { queryKeys, unwrap } from '@masarat/ui/lib/query'
import { useSessionState } from '@masarat/ui/lib/useSessionState'
import { PanelHeader, PeriodToggle, QueryState, RangeLabel, RefreshButton } from './parts'

// The platform admin's overview: what was paid through Masarat, Masarat's cut (the manifest fee),
// the government's fees by type, how many bills got paid, growth, and Masarat's cut per month
function OverviewPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const [period, setPeriod] = useSessionState<OpsPeriod>('ops.overview.period', 'month')
  const query = useQuery({
    queryKey: queryKeys.opsOverview(period),
    queryFn: () => unwrap(api.ops.overview(period))
  })
  const data = query.data

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.overview.title')} subtitle={t('ops.overview.subtitle')}>
        <PeriodToggle value={period} onChange={setPeriod} />
        <RefreshButton pending={query.isFetching} onClick={() => void query.refetch()} />
      </PanelHeader>

      {!data ? (
        <QueryState error={query.isError} />
      ) : (
        <>
          <RangeLabel range={data.range} />
          {data.stale && <FormAlert message={t('ops.overview.stale')} />}
          {data.historyBehind && <FormAlert message={t('ops.historyBehind')} />}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
            <KpiCard
              icon={Banknote}
              label={t('ops.overview.kpis.platformFee')}
              value={format.compactCurrency(data.platformFee.amount)}
              title={format.currency(data.platformFee.amount)}
              caption={t('ops.overview.kpis.platformFeeHint', {
                value: format.number(data.platformFee.bills)
              })}
            />
            <KpiCard
              icon={Landmark}
              label={t('ops.overview.kpis.revenue')}
              value={format.compactCurrency(data.revenue.amount)}
              title={format.currency(data.revenue.amount)}
              caption={t('ops.overview.kpis.revenueHint', {
                value: format.number(data.revenue.bills)
              })}
            />
            <KpiCard
              icon={Percent}
              label={t('ops.overview.kpis.paidShare')}
              value={
                data.bills.issued === 0 ? '—' : format.percent(data.bills.paid / data.bills.issued)
              }
              caption={t('ops.overview.kpis.paidShareHint', {
                paid: format.number(data.bills.paid),
                issued: format.number(data.bills.issued)
              })}
            />
            <KpiCard
              icon={Building2}
              label={t('ops.overview.kpis.companies')}
              value={format.number(data.growth.companies)}
              caption={t('ops.overview.kpis.inPeriod')}
            />
            <KpiCard
              icon={Truck}
              label={t('ops.overview.kpis.vehicles')}
              value={format.number(data.growth.vehicles)}
              caption={t('ops.overview.kpis.inPeriod')}
            />
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card title={t('ops.overview.govtFees.title')}>
              <p className="-mt-2 text-xs text-stone-500">{t('ops.overview.govtFees.hint')}</p>
              {data.govtFees.length === 0 ? (
                <p className="py-8 text-center text-sm text-stone-500">{t('ops.overview.empty')}</p>
              ) : (
                <BarList
                  items={data.govtFees.map((fee) => ({
                    key: fee.code,
                    label: <bdi>{format.chargeName(fee)}</bdi>,
                    value: fee.amount,
                    valueLabel: format.currency(fee.amount)
                  }))}
                />
              )}
            </Card>

            <Card title={t('ops.overview.monthly.title', { year: data.range.to.slice(0, 4) })}>
              <p className="-mt-2 text-xs text-stone-500">{t('ops.overview.monthly.hint')}</p>
              {data.monthly.length === 0 ? (
                <p className="py-8 text-center text-sm text-stone-500">{t('ops.overview.empty')}</p>
              ) : (
                <div className="-mx-5 overflow-x-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t('ops.overview.monthly.month')}</th>
                        <th className="text-end">{t('ops.overview.monthly.bills')}</th>
                        <th className="text-end">{t('ops.overview.monthly.amount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.monthly.map((month) => (
                        <tr key={month.month}>
                          <td className="tabular-nums">{month.month}</td>
                          <td className="text-end tabular-nums">{format.number(month.bills)}</td>
                          <td className="text-end tabular-nums">{format.currency(month.amount)}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td>{t('ops.overview.monthly.total')}</td>
                        <td className="text-end tabular-nums">
                          {format.number(data.monthly.reduce((sum, m) => sum + m.bills, 0))}
                        </td>
                        <td className="text-end tabular-nums">
                          {format.currency(data.monthly.reduce((sum, m) => sum + m.amount, 0))}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

export default OverviewPanel
