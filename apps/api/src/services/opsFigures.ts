// The platform admin's figures (ops.masarat.com → Overview and Trips): what was paid through the
// system and Masarat's cut of it, the government's fees by type, the bills' collection, growth, and
// the trips booked from and to each city or state; for today, this month or the year to date.
//
// They never read the trip tables in bulk, so they can't slow the system: revenue comes from the
// daily revenue summary (kept exact in the payment's own transaction), bills and trips from the
// dashboard's nightly aggregates for the days before today plus one small query on today's live
// rows. Everything reads the read replica when there is one, and each answer is kept in Redis for a
// minute. Figures to the minute aren't needed (availability over consistency): the aggregates'
// statuses are as of their last night.
import { sql, type SQL } from 'drizzle-orm'
import { formatDay, parseDay } from '@masarat/shared/analytics'
import { MANIFEST_STATUSES, type ManifestStatus } from '@masarat/shared/fleet'
import type {
  OpsOverview,
  OpsPeriod,
  OpsRange,
  OpsReference,
  OpsTripLevel,
  OpsTrips
} from '@masarat/shared/ops'
import { MANIFEST_FEE_CODE } from '@masarat/shared/tax'
import { getReadDb } from '../db'
import { config } from '../config'
import { cachedValue } from './dashboardCache'
import { isSummaryStale } from './dailyRevenue'
import { aggregatedThrough, factSource } from './dashboardFacts'

// Seconds an answer is kept (none when the dashboard cache is off, as in the tests)
const cacheS = (): number => (config.dashboardCacheS > 0 ? 60 : 0)

// The period's first day and today (both included), in Sudan time
export function opsRange(period: OpsPeriod, now = new Date()): OpsRange {
  const today = formatDay(now)
  const from =
    period === 'today'
      ? today
      : period === 'month'
        ? `${today.slice(0, 8)}01`
        : `${today.slice(0, 5)}01-01`
  return { period, from, to: today }
}

// Today's local midnight and the next one: the live queries' bounds on today's rows (so a request
// that runs past midnight doesn't count tomorrow's rows under today)
const todayStart = (range: OpsRange): SQL => sql`${range.to}::date::timestamptz`
const todayEnd = (range: OpsRange): SQL => sql`(${range.to}::date + 1)::timestamptz`

// Days the live fallback may compute when the nightly aggregates are behind (one missed night):
// any more, and the figures read only what's stored and say the history is incomplete, so a stuck
// job can never turn these pages into reads of the trip tables
const MAX_LIVE_DAYS = 2

// The aggregates' watermark to read the history with, and whether they're too far behind for it
async function history(
  db: ReturnType<typeof getReadDb>,
  range: OpsRange
): Promise<{ through: string; behind: boolean }> {
  const yesterday = addDays(range.to, -1)
  const through = await aggregatedThrough(db)
  // Behind: past days that only a long live computation could cover
  const behind =
    range.from <= yesterday && (through === null || through < addDays(range.to, -MAX_LIVE_DAYS))
  // Behind, the stored rows are read as they are (nothing computed live); otherwise any missed
  // night is computed live as the government's dashboard does
  return { through: behind ? yesterday : (through ?? addDays(range.from, -1)), behind }
}

const addDays = (day: string, days: number): string => {
  const date = parseDay(day)!
  date.setDate(date.getDate() + days)
  return formatDay(date)
}

const num = (value: unknown): number => Number(value ?? 0)

export async function opsOverview(period: OpsPeriod): Promise<OpsOverview> {
  const range = opsRange(period)
  return cachedValue('ops:overview', range, cacheS(), async () => {
    const db = getReadDb()
    const { through, behind } = await history(db, range)
    const yearStart = `${range.to.slice(0, 5)}01-01`
    const [revenue, monthly, billsPast, billsToday, growth, stale] = await Promise.all([
      // The period's revenue: the total, and each charge under its latest name
      db.execute<{
        dimension: string
        key: string
        name: string | null
        name_ar: string | null
        revenue: number
        trips: number
      }>(sql`
        SELECT dimension, key,
               (array_agg(name ORDER BY day DESC))[1] AS name,
               (array_agg(name_ar ORDER BY day DESC))[1] AS name_ar,
               sum(revenue)::float8 AS revenue, sum(trips)::int AS trips
        FROM daily_revenue
        WHERE day >= ${range.from} AND day <= ${range.to} AND dimension IN ('total', 'charge')
        GROUP BY dimension, key`),
      // Masarat's cut per month of this year
      db.execute<{ month: string; revenue: number; trips: number }>(sql`
        SELECT to_char(day::date, 'YYYY-MM') AS month, sum(revenue)::float8 AS revenue,
               sum(trips)::int AS trips
        FROM daily_revenue
        WHERE dimension = 'charge' AND key = ${MANIFEST_FEE_CODE} AND day >= ${yearStart}
          AND day <= ${range.to}
        GROUP BY 1 ORDER BY 1`),
      // Bills issued before today, and the paid ones among them, from the aggregates
      db.execute<{ kind: string; value: number; n: number }>(sql`
        SELECT f.kind, sum(f.value)::float8 AS value, sum(f.n)::int AS n
        FROM ${factSource(range.from, range.to, through, { months: true })}
        WHERE f.kind IN ('billed', 'billed_paid')
        GROUP BY f.kind`),
      // Today's bills, live (the payments' (created_at, status, amount) index)
      db.execute<{ issued: number; paid: number; issued_amount: number; paid_amount: number }>(sql`
        SELECT count(*)::int AS issued,
               count(*) FILTER (WHERE status = 'paid')::int AS paid,
               coalesce(sum(amount), 0)::float8 AS issued_amount,
               coalesce(sum(amount) FILTER (WHERE status = 'paid'), 0)::float8 AS paid_amount
        FROM payments WHERE created_at >= ${todayStart(range)} AND created_at < ${todayEnd(range)}`),
      db.execute<{ companies: number; vehicles: number }>(sql`
        SELECT (SELECT count(*) FROM companies
                WHERE created_at >= ${range.from}::date AND created_at < ${todayEnd(range)})::int AS companies,
               (SELECT count(*) FROM vehicles
                WHERE created_at >= ${range.from}::date AND created_at < ${todayEnd(range)})::int AS vehicles`),
      isSummaryStale(db)
    ])

    const total = revenue.find((r) => r.dimension === 'total')
    const charges = revenue.filter((r) => r.dimension === 'charge')
    const fee = charges.find((r) => r.key === MANIFEST_FEE_CODE)
    const past = (kind: string): { value: number; n: number } => {
      const row = billsPast.find((r) => r.kind === kind)
      return { value: num(row?.value), n: num(row?.n) }
    }
    const today = billsToday[0]
    return {
      range,
      revenue: { amount: num(total?.revenue), bills: num(total?.trips) },
      platformFee: { amount: num(fee?.revenue), bills: num(fee?.trips) },
      govtFees: charges
        .filter((r) => r.key !== MANIFEST_FEE_CODE)
        .map((r) => ({
          code: r.key,
          name: r.name ?? r.key,
          nameAr: r.name_ar ?? r.name ?? r.key,
          amount: num(r.revenue)
        }))
        .sort((a, b) => b.amount - a.amount),
      monthly: monthly.map((m) => ({
        month: m.month,
        amount: num(m.revenue),
        bills: num(m.trips)
      })),
      bills: {
        issued: past('billed').n + num(today?.issued),
        paid: past('billed_paid').n + num(today?.paid),
        issuedAmount: past('billed').value + num(today?.issued_amount),
        paidAmount: past('billed_paid').value + num(today?.paid_amount)
      },
      growth: { companies: num(growth[0]?.companies), vehicles: num(growth[0]?.vehicles) },
      stale,
      historyBehind: behind
    }
  })
}

export async function opsTrips(period: OpsPeriod, level: OpsTripLevel): Promise<OpsTrips> {
  const range = opsRange(period)
  return cachedValue('ops:trips', { range, level }, cacheS(), async () => {
    const db = getReadDb()
    const { through, behind } = await history(db, range)
    // A city's id, or its state's
    const place = (city: SQL): SQL =>
      level === 'city' ? city : sql`(SELECT state_id FROM cities WHERE id = ${city})`
    const rows = await db.execute<{
      origin: number
      destination: number
      status: string
      n: number
    }>(sql`
      WITH booked AS (
        SELECT f.origin_city_id AS origin, f.destination_city_id AS destination, f.key AS status,
               f.n
        FROM ${factSource(range.from, range.to, through, { months: true })}
        WHERE f.kind = 'status'
        UNION ALL
        SELECT origin_city_id, destination_city_id, status, count(*)::int
        FROM manifests WHERE created_at >= ${todayStart(range)} AND created_at < ${todayEnd(range)}
        GROUP BY 1, 2, 3
      )
      SELECT ${place(sql`booked.origin`)} AS origin, ${place(sql`booked.destination`)} AS destination,
             status, sum(n)::int AS n
      FROM booked
      WHERE origin IS NOT NULL AND destination IS NOT NULL
      GROUP BY 1, 2, 3`)

    const pairs = new Map<string, OpsTrips['rows'][number]>()
    const places = new Map<number, { id: number; outgoing: number; incoming: number }>()
    const placeOf = (id: number): { id: number; outgoing: number; incoming: number } => {
      let entry = places.get(id)
      if (!entry) places.set(id, (entry = { id, outgoing: 0, incoming: 0 }))
      return entry
    }
    let total = 0
    for (const row of rows) {
      const n = num(row.n)
      if (n === 0) continue
      const origin = num(row.origin)
      const destination = num(row.destination)
      const key = `${origin}-${destination}`
      let pair = pairs.get(key)
      if (!pair)
        pairs.set(
          key,
          (pair = { originId: origin, destinationId: destination, total: 0, byStatus: {} })
        )
      pair.total += n
      if (MANIFEST_STATUSES.includes(row.status as ManifestStatus)) {
        const status = row.status as ManifestStatus
        pair.byStatus[status] = (pair.byStatus[status] ?? 0) + n
      }
      placeOf(origin).outgoing += n
      placeOf(destination).incoming += n
      total += n
    }
    return {
      range,
      level,
      total,
      rows: [...pairs.values()].sort((a, b) => b.total - a.total),
      places: [...places.values()],
      historyBehind: behind
    }
  })
}

// The cities and states, for the trips' table and map
export async function opsReference(): Promise<OpsReference> {
  const db = getReadDb()
  const [states, cities] = await Promise.all([
    db.execute<{ id: number; name: string; name_ar: string }>(
      sql`SELECT id, name, name_ar FROM states ORDER BY id`
    ),
    db.execute<{
      id: number
      name: string
      name_ar: string
      state_id: number
      lat: number
      lng: number
    }>(sql`SELECT id, name, name_ar, state_id, lat, lng FROM cities ORDER BY id`)
  ])
  return {
    states: states.map((s) => ({ id: num(s.id), name: s.name, nameAr: s.name_ar })),
    cities: cities.map((c) => ({
      id: num(c.id),
      name: c.name,
      nameAr: c.name_ar,
      stateId: num(c.state_id),
      lat: Number(c.lat),
      lng: Number(c.lng)
    }))
  }
}
