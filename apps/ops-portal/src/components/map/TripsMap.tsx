import { useTranslation } from 'react-i18next'
import type { OpsReference, OpsTripLevel, OpsTrips } from '@masarat/shared/ops'
import { useFormat } from '@masarat/ui/lib/format'
import { MAP_HEIGHT, MAP_WIDTH, STATE_SHAPES, project } from './sudanStates'

export type MapDirection = 'both' | 'outgoing' | 'incoming'

// The brand greens from light to dark (brand-50 … brand-900), for shading the states
const SHADES = ['#ebf7f1', '#c9ead9', '#93d4b4', '#4fb385', '#03814c', '#036a40', '#01392e']

// Sudan's states, shaded by their trips (by state), or with a dot per city sized by its trips (by
// city). Drawn from the bundled borders (sudanStates.ts), so it needs no map service.
function TripsMap({
  trips,
  reference,
  direction
}: {
  trips: OpsTrips
  reference: OpsReference
  direction: MapDirection
}): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const valueOf = (place: { outgoing: number; incoming: number }): number =>
    direction === 'outgoing'
      ? place.outgoing
      : direction === 'incoming'
        ? place.incoming
        : place.outgoing + place.incoming
  const byId = new Map(trips.places.map((p) => [p.id, p]))
  const max = Math.max(1, ...trips.places.map(valueOf))
  const level: OpsTripLevel = trips.level
  const stateIds = new Map(reference.states.map((s) => [s.name, s.id]))
  const title = (name: string, id: number): string => {
    const place = byId.get(id)
    return t('ops.trips.map.place', {
      name,
      outgoing: format.number(place?.outgoing ?? 0),
      incoming: format.number(place?.incoming ?? 0)
    })
  }

  // A state's fill: by its trips when the map is by state, plain otherwise
  const fillOf = (name: string | null): string => {
    if (level !== 'state' || name === null) return '#f5f5f4'
    const place = byId.get(stateIds.get(name) ?? -1)
    const value = place ? valueOf(place) : 0
    if (value === 0) return '#f5f5f4'
    const step = Math.min(SHADES.length - 1, Math.floor((value / max) * (SHADES.length - 1)))
    return SHADES[Math.max(1, step)]
  }

  return (
    <figure className="flex flex-col gap-3">
      <svg
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        role="img"
        aria-label={t('ops.trips.map.label')}
        className="h-auto w-full"
      >
        {STATE_SHAPES.map((shape, i) => {
          const state = reference.states.find((s) => s.name === shape.name)
          return (
            <path
              key={shape.name ?? `other-${i}`}
              d={shape.d}
              fill={fillOf(shape.name)}
              stroke="#a8a29e"
              strokeWidth={1}
              strokeLinejoin="round"
            >
              {state && (
                <title>
                  {/* By state, the state's trips; by city, just its name (the dots carry the
                      cities' counts, and their ids aren't the states') */}
                  {level === 'state'
                    ? title(format.isArabic ? state.nameAr : state.name, state.id)
                    : format.isArabic
                      ? state.nameAr
                      : state.name}
                </title>
              )}
            </path>
          )
        })}
        {level === 'city' &&
          reference.cities.map((city) => {
            const place = byId.get(city.id)
            const value = place ? valueOf(place) : 0
            if (value === 0) return null
            const { x, y } = project(city.lat, city.lng)
            return (
              <circle
                key={city.id}
                cx={x}
                cy={y}
                r={4 + 22 * Math.sqrt(value / max)}
                fill="#03814c"
                fillOpacity={0.55}
                stroke="#01392e"
                strokeWidth={1.5}
              >
                <title>{title(format.city(city), city.id)}</title>
              </circle>
            )
          })}
      </svg>
      {/* The places' counts for screen readers: the drawing is one image to them */}
      <ul className="sr-only">
        {trips.places.map((place) => {
          const name =
            level === 'state'
              ? reference.states.find((s) => s.id === place.id)
              : reference.cities.find((c) => c.id === place.id)
          return (
            <li key={place.id}>
              {title(name ? (format.isArabic ? name.nameAr : name.name) : '—', place.id)}
            </li>
          )
        })}
      </ul>
      <figcaption className="flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
        {level === 'state' ? (
          <span className="flex items-center gap-2">
            {t('ops.trips.map.fewer')}
            <span className="flex">
              {SHADES.slice(1).map((shade) => (
                <span key={shade} className="h-3 w-6" style={{ background: shade }} />
              ))}
            </span>
            {t('ops.trips.map.more')}
          </span>
        ) : (
          <span />
        )}
        <span>{t('ops.trips.map.attribution')}</span>
      </figcaption>
    </figure>
  )
}

export default TripsMap
