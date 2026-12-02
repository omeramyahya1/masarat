// Replaces apps/api/src/services/opsSystem.ts: the developer's System page (ops.masarat.com) with
// simulated figures. The desktop has no real deployment to show (one process, PGlite, memory for
// Redis), so the page shows what a production system looks like instead: the same fields as the
// real one, with plausible values that follow the time of day and drift a little from minute to
// minute (a generator seeded by the minute), so Refresh looks alive without jumping around.
import type { OpsSystem } from '@masarat/shared/ops'
import { DEMO_OPS_ACCOUNTS } from '@masarat/shared/demo'
import { formatDay } from '@masarat/shared/analytics'
import { JOB_NAMES } from '../../../../api/src/services/jobs'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

// A small deterministic generator (mulberry32): the same minute gives the same figures
function generator(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

// How busy the platform is at this hour (Sudan time): 0 at night, 1 at midday
function busyness(now: Date): number {
  const hour = now.getHours() + now.getMinutes() / 60
  if (hour < 6 || hour >= 22) return 0.05
  return Math.max(0.05, Math.sin(((hour - 6) / 16) * Math.PI))
}

// Today at hh:mm, or yesterday's if that hasn't come yet
function lastAt(now: Date, hours: number, minutes: number): number {
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  if (at.getTime() > now.getTime()) at.setDate(at.getDate() - 1)
  return at.getTime()
}

const between = (random: () => number, low: number, high: number): number =>
  Math.round(low + random() * (high - low))

export async function opsSystem(): Promise<OpsSystem> {
  const now = new Date()
  const random = generator(Math.floor(now.getTime() / MINUTE_MS))
  const busy = busyness(now)
  // The platform admin is online in working hours, the developer is the one looking
  const adminOnline = busy > 0.3
  const [admin, dev] = DEMO_OPS_ACCOUNTS

  // When each job last ran, as the real schedule would have it
  const lastRun: Record<(typeof JOB_NAMES)[number], { at: number; ms: number }> = {
    'sessions.purge': {
      at: Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + 4_000,
      ms: between(random, 40, 140)
    },
    'uploads.sweep': { at: lastAt(now, 3, 10), ms: between(random, 800, 2_600) },
    'trips.archive': { at: lastAt(now, 1, 12), ms: between(random, 42_000, 88_000) },
    'dashboard.aggregate': { at: lastAt(now, 1, 4), ms: between(random, 24_000, 61_000) },
    'logs.cleanup': { at: lastAt(now, 0, 30), ms: between(random, 20, 90) },
    'exports.sweep': {
      at: Math.floor(now.getTime() / (10 * MINUTE_MS)) * 10 * MINUTE_MS + 2_000,
      ms: between(random, 30, 160)
    }
  }
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  // A national database grows by about 140 MB a day
  const days = Math.floor(now.getTime() / (24 * HOUR_MS)) - 20_400

  return {
    checkedAt: now.getTime(),
    sessions: {
      company: between(random, 10, 16) + Math.round(46 * busy),
      govt: between(random, 1, 3) + Math.round(7 * busy),
      ops: adminOnline ? 2 : 1
    },
    opsOnline: [
      { username: dev.username, fullName: dev.fullName, role: dev.role },
      ...(adminOnline
        ? [{ username: admin.username, fullName: admin.fullName, role: admin.role }]
        : [])
    ],
    health: { postgres: 'ok', redis: 'ok', storage: 'ok' },
    database: {
      sizeBytes: 48_200_000_000 + days * 140_000_000 + between(random, 0, 40_000_000),
      connections: [
        { state: 'idle', count: between(random, 14, 22) },
        { state: 'active', count: between(random, 2, 4) + Math.round(6 * busy) },
        { state: 'idle in transaction', count: random() < 0.2 ? 1 : 0 }
      ],
      replica: { configured: true, lagSeconds: Math.round((0.1 + random() * 0.7) * 100) / 100 }
    },
    redis: { usedMemoryBytes: between(random, 180_000_000, 232_000_000) },
    exportQueue: { queued: random() < 0.15 ? 1 : 0, running: random() < 0.25 ? 1 : 0 },
    jobs: JOB_NAMES.map((name) => ({ name, run: { ok: true, ...lastRun[name] } })),
    aggregatedThrough: formatDay(yesterday),
    summaryStale: false
  }
}
