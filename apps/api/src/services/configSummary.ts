// What the developer's System page shows of the settings each process runs with: an allow-list,
// read-only. Connection settings show where they point (host, port, database or bucket), never a
// user, password or key. Settings change with a deploy, not from a page: they're read at startup,
// several are secrets, and every API copy and worker must agree on them.
//
// The export workers are other processes: each writes its own list to Redis when it starts and
// every few minutes (`config:workers`, by instance), so the page can show them beside the API's.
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
    setting('SITE_URL', c.siteUrl),
    setting('OWNER_URL', c.ownerUrl),
    setting('GOVT_URL', c.govtUrl),
    setting('OPS_URL', c.opsUrl),
    setting('COOKIE_DOMAIN', c.cookieDomain ?? null),
    setting('TRUST_PROXY', c.trustProxy)
  ]
}

// This process's settings, as the page lists them
export function ownConfig(role: ProcessConfig['role']): ProcessConfig {
  return { instance, role, at: Date.now(), settings: configSettings() }
}

// An export worker writes its settings for the page (at start, then every few minutes)
export async function publishWorkerConfig(): Promise<void> {
  const redis = getRedis()
  const raw = await withTimeout(redis.get(WORKERS_KEY))
  const workers: Record<string, ProcessConfig> = raw ? JSON.parse(String(raw)) : {}
  const now = Date.now()
  for (const [name, worker] of Object.entries(workers)) {
    if (now - worker.at > WORKER_STALE_MS) delete workers[name]
  }
  workers[instance] = ownConfig('exports')
  await withTimeout(redis.set(WORKERS_KEY, JSON.stringify(workers), 'EX', WORKER_STALE_MS / 1000))
}

// The export workers that wrote in the last hour
export async function workerConfigs(): Promise<ProcessConfig[]> {
  const raw = await withTimeout(getRedis().get(WORKERS_KEY))
  if (!raw) return []
  const now = Date.now()
  return Object.values(JSON.parse(String(raw)) as Record<string, ProcessConfig>)
    .filter((worker) => now - worker.at <= WORKER_STALE_MS)
    .sort((a, b) => a.instance.localeCompare(b.instance))
}
