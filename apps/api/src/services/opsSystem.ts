// The developer's status page (ops.masarat.com → System): who is signed in now, the health of the
// parts this API instance depends on, the database's size and connections (and a replica's lag),
// Redis's memory, the export queue, and when each background job last ran. Grafana keeps the
// history and the alerts; this is a quick look. Small queries only, kept in Redis for 15 s.
import { sql } from 'drizzle-orm'
import { USER_KINDS, type UserKind } from '@masarat/shared/permissions'
import type { OpsSystem } from '@masarat/shared/ops'
import { getDb, getReadDb, hasReadReplica } from '../db'
import { config } from '../config'
import { cachedValue } from './dashboardCache'
import { ownConfig, workerConfigs } from './configSummary'
import { isSummaryStale } from './dailyRevenue'
import { aggregatedThrough } from './dashboardFacts'
import { queueSizes } from './exportQueue'
import { readiness } from './health'
import { JOB_NAMES, jobRuns } from './jobs'
import { getRedis, withTimeout } from './redis'
import { IDLE_MS } from './sessions'

// Seconds an answer is kept (none when the dashboard cache is off, as in the tests)
const cacheS = (): number => (config.dashboardCacheS > 0 ? 15 : 0)

// A value, or null when its source can't answer (an unreachable Redis, a permission, …)
async function orNull<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch {
    return null
  }
}

// Redis's used_memory, from INFO
async function redisMemory(): Promise<number | null> {
  const info = await withTimeout(getRedis().send('INFO', ['memory']))
  const match = String(info).match(/used_memory:(\d+)/)
  return match ? Number(match[1]) : null
}

export function opsSystem(): Promise<OpsSystem> {
  return cachedValue('ops:system', {}, cacheS(), async () => {
    const db = getDb()
    // As text: postgres.js takes no Date in a raw query
    const idleSince = new Date(Date.now() - IDLE_MS).toISOString()
    const [
      sessions,
      online,
      size,
      connections,
      lag,
      memory,
      queue,
      jobs,
      health,
      through,
      stale,
      workers
    ] = await Promise.all([
      // Each part on its own: one that fails is shown as unknown, the others still answer
      orNull(() =>
        db.execute<{ kind: UserKind; n: number }>(sql`
            SELECT u.kind, count(*)::int AS n
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.expires_at > now() AND s.last_seen_at > ${idleSince}::timestamptz
            GROUP BY u.kind`)
      ),
      orNull(() =>
        db.execute<{ username: string; full_name: string; role: string }>(sql`
            SELECT DISTINCT u.username, u.full_name, r.key AS role
            FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
            WHERE u.kind = 'ops' AND s.expires_at > now()
              AND s.last_seen_at > ${idleSince}::timestamptz
            ORDER BY u.username`)
      ),
      orNull(async () => {
        const [row] = await db.execute<{ bytes: number }>(
          sql`SELECT pg_database_size(current_database())::float8 AS bytes`
        )
        return Number(row.bytes)
      }),
      orNull(() =>
        db.execute<{ state: string | null; n: number }>(sql`
            SELECT state, count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() GROUP BY state ORDER BY 2 DESC`)
      ),
      hasReadReplica()
        ? orNull(async () => {
            // Unknown unless the replica is streaming from the primary (a broken link leaves it
            // "caught up" with what it last received); streaming and caught up, no lag however
            // long ago the last transaction was; otherwise how old the last replayed one is
            const [row] = await getReadDb().execute<{ lag: number | null }>(sql`
                SELECT CASE
                  WHEN NOT EXISTS (SELECT 1 FROM pg_stat_wal_receiver WHERE status = 'streaming')
                    THEN NULL
                  WHEN pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() THEN 0
                  ELSE extract(epoch FROM now() - pg_last_xact_replay_timestamp())
                END::float8 AS lag`)
            return row.lag === null ? null : Number(row.lag)
          })
        : Promise.resolve(null),
      orNull(redisMemory),
      orNull(queueSizes),
      jobRuns(),
      readiness(),
      orNull(aggregatedThrough),
      orNull(() => isSummaryStale(db)),
      orNull(workerConfigs)
    ])
    let counts: Record<UserKind, number> | null = null
    if (sessions) {
      counts = Object.fromEntries(USER_KINDS.map((kind) => [kind, 0])) as Record<UserKind, number>
      for (const row of sessions) counts[row.kind] = Number(row.n)
    }
    return {
      checkedAt: Date.now(),
      sessions: counts,
      opsOnline:
        online?.map((u) => ({ username: u.username, fullName: u.full_name, role: u.role })) ?? null,
      health: health.checks,
      database: {
        sizeBytes: size,
        connections: (connections ?? []).map((c) => ({
          state: c.state ?? 'unknown',
          count: Number(c.n)
        })),
        replica: { configured: hasReadReplica(), lagSeconds: lag }
      },
      redis: { usedMemoryBytes: memory },
      exportQueue: { queued: queue?.queued ?? null, running: queue?.running ?? null },
      jobs: JOB_NAMES.map((name) => ({ name, run: jobs[name] ?? null })),
      aggregatedThrough: through ?? null,
      summaryStale: stale,
      config: { api: ownConfig('api'), workers }
    }
  })
}
