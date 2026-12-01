import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, RefreshCw } from 'lucide-react'
import { OPS_PERIODS, type OpsPeriod, type OpsRange } from '@masarat/shared/ops'
import { parseDay } from '@masarat/shared/analytics'
import { FormAlert } from '@masarat/ui/components/form/fields'
import { Segmented } from '@masarat/ui/components/ui/Segmented'
import { useFormat } from '@masarat/ui/lib/format'

// A section's title and subtitle, with its controls on the side
export function PanelHeader({
  title,
  subtitle,
  children
}: {
  title: string
  subtitle: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-stone-900">{title}</h2>
        <p className="max-w-2xl text-sm text-stone-500">{subtitle}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

// Today, this month or the year to date
export function PeriodToggle({
  value,
  onChange
}: {
  value: OpsPeriod
  onChange: (period: OpsPeriod) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Segmented
      label={t('ops.period.label')}
      options={OPS_PERIODS.map((p) => ({ value: p, label: t(`ops.period.${p}`) }))}
      value={value}
      onChange={onChange}
    />
  )
}

export function RefreshButton({
  pending,
  onClick
}: {
  pending: boolean
  onClick: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={onClick}>
      <RefreshCw size={14} className={pending ? 'animate-spin' : undefined} />
      {t('ops.refresh')}
    </button>
  )
}

// "1 Dec 2026 to 1 Dec 2026" for a period
export function RangeLabel({ range }: { range: OpsRange }): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const day = (value: string): string => format.date(parseDay(value)?.getTime() ?? 0)
  return (
    <p className="text-xs text-stone-500">
      {range.from === range.to
        ? day(range.from)
        : t('ops.range', { from: day(range.from), to: day(range.to) })}
    </p>
  )
}

// While a query loads, or when it failed
export function QueryState({ error }: { error: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  return error ? (
    <FormAlert message={t('ops.error')} />
  ) : (
    <div className="flex justify-center py-16 text-stone-400">
      <LoaderCircle className="animate-spin" />
    </div>
  )
}
