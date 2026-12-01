import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import type { CityRecord } from '@masarat/shared/fleet'
import { useFormat } from '@masarat/ui/lib/format'

// Small building blocks shared by the dashboard cards (Card and Segmented live in packages/ui)
export { Card } from '@masarat/ui/components/ui/Card'
export { Segmented } from '@masarat/ui/components/ui/Segmented'

export function Empty(): React.JSX.Element {
  const { t } = useTranslation()
  return <p className="py-8 text-center text-sm text-stone-500">{t('govt.dashboard.empty')}</p>
}

// "Origin → Destination" in the current language
export function RouteLabel({
  cities,
  originId,
  destinationId
}: {
  cities: readonly CityRecord[]
  originId: number
  destinationId: number
}): React.JSX.Element {
  const format = useFormat()
  const city = (id: number): string => format.city(cities.find((c) => c.id === id))
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {city(originId)}
      <ArrowRight size={14} className="shrink-0 text-stone-400 rtl:-scale-x-100" />
      {city(destinationId)}
    </span>
  )
}
