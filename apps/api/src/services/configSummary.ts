// What the developer's System page shows of the settings each process runs with: an allow-list,
// read-only. Connection settings show where they point (host, port, database or bucket), and web
// addresses show without any user or password: never a password or key. Settings change with a
// deploy, not from a page: they're read at startup, several are secrets, and every API copy and
// worker must agree on them.
//
// The export workers are other processes: each writes its own list to Redis when it starts and
// every few minutes (`config:workers`, a field per worker process), so the page can show them
// beside the API's.
import type { ConfigSetting, ProcessConfig } from '@masarat/shared/ops'
import { config } from '../config'
import { instance } from '../log'
import { getRedis, withTimeout } from './redis'

const WORKERS_KEY = 'config:workers'
// A worker that hasn't written for this long is gone
const WORKER_STALE_MS = 60 * 60_000

// Where a connection URL points, without its user or password: "db.internal:5432/masarat"
export function whereTo(url: string | null): string {
  if (!url) return '—'
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
  } catch {
    return '(unreadable)'
  }
}

// A web address without any user or password in it: "https://ops.masarat.com"
export function withoutCredentials(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.username = ''
    parsed.password = ''
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return '(unreadable)'
  }
}

export function configSettings(c = config): ConfigSetting[] {
  const setting = (name: string, value: string | number | boolean | null): ConfigSetting => ({
    name,
    value: value === null ? '—' : String(value)
  })
  return [
    setting('APP_ENV', c.appEnv),
    setting('DEMO_MODE', c.demoMode),
    setting('TZ', c.timeZone),
    setting('PORT', c.port),
    setting('REUSE_PORT', c.reusePort),
    setting('DATABASE_URL', whereTo(c.databaseUrl)),
    setting('REPLICA_DATABASE_URL', whereTo(c.replicaDatabaseUrl)),
    setting('DB_POOL_MAX', c.dbPoolMax),
    setting('STATEMENT_TIMEOUT_MS', c.statementTimeoutMs),
    setting('EXPORT_STATEMENT_TIMEOUT_MS', c.exportStatementTimeoutMs),
    setting('REQUEST_TIMEOUT_S', c.requestTimeoutS),
    setting('SHUTDOWN_GRACE_MS', c.shutdownGraceMs),
    setting('MAX_IN_FLIGHT', c.maxInFlight),
    setting('EXPORT_CONCURRENCY', c.exportConcurrency ?? 'one per account that may export'),
    setting('REDIS_URL', whereTo(c.redisUrl)),
    setting('S3_ENDPOINT', whereTo(c.s3.endpoint)),
    setting('S3_BUCKET', c.s3.bucket),
    setting('S3_REGION', c.s3.region),
    setting('HOT_DAYS', c.hotDays),
    setting('DASHBOARD_CACHE_S', c.dashboardCacheS),
    setting('VERIFY_RATE_LIMIT', c.verifyRateLimit),
    setting('LOG_LEVEL', c.log.level),
    setting('LOG_DIR', c.log.dir),
    setting('LOG_RETENTION_DAYS', c.log.retentionDays),
    setting('METRICS_PORT', c.metricsPort),
    setting('METRICS_HOST', c.metricsHost),
    setting('SITE_URL', withoutCredentials(c.siteUrl)),
    setting('OWNER_URL', withoutCredentials(c.ownerUrl)),
    setting('GOVT_URL', withoutCredentials(c.govtUrl)),
    setting('OPS_URL', withoutCredentials(c.opsUrl)),
    setting('COOKIE_DOMAIN', c.cookieDomain ?? null),
    setting('TRUST_PROXY', c.trustProxy)
  ]
}

// This process's settings, as the page lists them
// A worker is told apart by its process too: several workers on one machine share its name
export function ownConfig(role: ProcessConfig['role']): ProcessConfig {
  const name = role === 'exports' ? `${instance} (pid ${process.pid})` : instance
  return { instance: name, role, at: Date.now(), settings: configSettings() }
}

// An export worker writes its settings for the page (at start, then every few minutes): its own
// field of one Redis hash, so workers reporting at the same moment never replace each other's. The
// hash lives an hour past the latest report; a stopped worker's field is dropped when it's read.
export async function publishWorkerConfig(): Promise<void> {
  const redis = getRedis()
  const own = ownConfig('exports')
  await withTimeout(redis.send('HSET', [WORKERS_KEY, own.instance, JSON.stringify(own)]))
  await withTimeout(redis.send('EXPIRE', [WORKERS_KEY, String(WORKER_STALE_MS / 1000)]))
}

// HGETALL's answer: a map (RESP3) or a flat list of field, value (RESP2)
function hashEntries(raw: unknown): [string, string][] {
  if (Array.isArray(raw)) {
    const pairs: [string, string][] = []
    for (let i = 0; i + 1 < raw.length; i += 2) pairs.push([String(raw[i]), String(raw[i + 1])])
    return pairs
  }
  return raw && typeof raw === 'object'
    ? Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, String(v)])
    : []
}

// The export workers that reported in the last hour. A stopped worker's field is left to the hash's
// own expiry (an hour after the last report): deleting it here could remove a report written just
// after this read.
export async function workerConfigs(): Promise<ProcessConfig[]> {
  const now = Date.now()
  return hashEntries(await withTimeout(getRedis().send('HGETALL', [WORKERS_KEY])))
    .map(([, value]) => JSON.parse(value) as ProcessConfig)
    .filter((worker) => now - worker.at <= WORKER_STALE_MS)
    .sort((a, b) => a.instance.localeCompare(b.instance))
}
