import { useTranslation } from 'react-i18next'
import type { CityRecord, ManifestStatus, PaymentStatus } from '@masarat/shared/fleet'
import type { RecentBill } from '@masarat/shared/dashboard'
import { useFormat } from '@masarat/ui/lib/format'
import PlateBadge from '@masarat/ui/components/fleet/PlateBadge'
import { STATUS_STYLES } from '@masarat/ui/components/trips/statusStyles'
import { Card, Empty, RouteLabel } from './parts'

// A bill's colour: the trip status it goes with
const BILL_STYLE: Record<PaymentStatus, ManifestStatus> = {
  pending: 'billed',
  paid: 'certified',
  cancelled: 'cancelled',
  expired: 'revoked',
  failed: 'revoked'
}

interface BillsProps {
  bills: readonly RecentBill[]
  // When each bill was issued, rather than its latest event (paid, or else issued): the Activity
  // section lists bills in the order they were issued
  issued?: boolean
  cities: readonly CityRecord[]
  // Opens the bill's trip in the read-only trip view
  onOpenTrip: (manifestId: number) => void
}

// Latest bills across all companies, paid, waiting or cancelled (the dashboard's card)
function RecentBills(props: BillsProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Card title={t('govt.dashboard.recent.title')}>
      {props.bills.length === 0 ? (
        <Empty />
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <BillsTable {...props} />
        </div>
      )}
    </Card>
  )
}

// The bills as a table: when, the company, vehicle and route, the amount and the payment's status
export function BillsTable({ bills, cities, onOpenTrip, issued }: BillsProps): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>{t('govt.dashboard.recent.date')}</th>
          <th>{t('govt.dashboard.recent.company')}</th>
          <th>{t('govt.dashboard.recent.vehicle')}</th>
          <th>{t('govt.dashboard.recent.route')}</th>
          <th className="text-end">{t('govt.dashboard.recent.amount')}</th>
          <th>{t('govt.dashboard.recent.status')}</th>
        </tr>
      </thead>
      <tbody>
        {bills.map((bill) => (
          <tr
            key={bill.billId}
            className="cursor-pointer hover:bg-stone-50"
            onClick={() => onOpenTrip(bill.manifestId)}
          >
            <td className="whitespace-nowrap">
              {/* Keyboard access to the row; the row itself handles mouse clicks */}
              <button
                type="button"
                className="text-start hover:underline"
                aria-label={t('govt.search.openTrip', { id: format.number(bill.manifestId) })}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenTrip(bill.manifestId)
                }}
              >
                {format.dateTime(issued ? bill.createdAt : (bill.paidAt ?? bill.createdAt))}
              </button>
              <div dir="ltr" className="font-mono text-[11px] text-stone-400">
                {bill.billId}
              </div>
            </td>
            <td>
              {/* Company names are Latin; isolate them so punctuation stays put in Arabic */}
              <bdi>{bill.companyName}</bdi>
            </td>
            <td>
              <PlateBadge plate={bill.plateNumber} />
            </td>
            <td>
              <RouteLabel
                cities={cities}
                originId={bill.originCityId}
                destinationId={bill.destinationCityId}
              />
            </td>
            <td className="text-end whitespace-nowrap tabular-nums">
              {format.currency(bill.amount)}
            </td>
            <td>
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ${
                  STATUS_STYLES[BILL_STYLE[bill.status]]
                }`}
              >
                {t(`govt.dashboard.recent.${bill.status}`)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default RecentBills
