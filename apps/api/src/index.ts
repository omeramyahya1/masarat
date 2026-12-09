// AMD API: one Hono app (app.ts) serving amd.gov.sd, owner.amd.gov.sd and govt.amd.gov.sd.
// This file runs the startup checks and tasks, serves the app, schedules the background jobs, and
// shuts down cleanly on SIGTERM / SIGINT (a deploy or a restart): it stops taking requests, lets
// the ones in flight finish (up to SHUTDOWN_GRACE_MS), then closes its connections.
import { app } from './app'
import { config } from './config'
import { closeDb } from './db'
import { flushLogs, log, removeOldLogs } from './log'
import { checkDbRole } from './services/dbRole'
import { sweepUnusedUploads } from './services/documents'
import { ensureDemoData } from './services/demoData'
import { markStopping } from './services/health'
import { scheduleJob, stopJobs } from './services/jobs'
import { expireDueBills } from './services/billExpiry'
import { nightlyArchive } from './services/archive'
import { nightlyDashboardAggregate } from './services/dashboardFacts'
import { purgeExpired } from './services/sessions'
import { closeRedis } from './services/redis'
import { serveMetrics, setProcessRole } from './metrics'

const HOUR_MS = 60 * 60 * 1000

async function fatal(message: string, err?: unknown): Promise<never> {
  log.error(message, err)
  await flushLogs()
  process.exit(1)
}

// The API must not connect as the owner or a superuser in production
const role = await checkDbRole().catch((err) => fatal('Cannot reach Postgres', err))
if (role.problems.length) {
  const message = `Database role ${role.role} ${role.problems.join(', ')}; connect as amd_app`
  if (config.production) await fatal(message)
  log.warn(message)
}

// The demo companies are seeded only in demo mode. (Exports are built by the export worker,
// src/exportWorker.ts, not here.)
if (config.demoMode) {
  await ensureDemoData()
  log.info('Demo mode: demo accounts and data are seeded')
}

scheduleJob({ name: 'sessions.purge', everyMs: HOUR_MS, exclusive: true, run: purgeExpired })
// Uploads that were never attached to a saved trip
scheduleJob({
  name: 'uploads.sweep',
  everyMs: 24 * HOUR_MS,
  exclusive: true,
  run: sweepUnusedUploads
})
// Finished trips older than HOT_DAYS move to the archive, in the quiet hours (services/archive.ts)
scheduleJob({ name: 'trips.archive', everyMs: HOUR_MS, exclusive: true, run: nightlyArchive })
// The dashboard's aggregates of the past days, once a night from 01:00 (services/dashboardFacts.ts);
// on a new database the first run fills them from the history
scheduleJob({
  name: 'dashboard.aggregate',
  everyMs: HOUR_MS,
  exclusive: true,
  run: nightlyDashboardAggregate
})
// Unpaid bills past their midnight: E-Sali cleared them (services/billExpiry.ts). Every few
// minutes, so they expire soon after midnight and a missed run catches up
scheduleJob({
  name: 'bills.expire',
  everyMs: 5 * 60 * 1000,
  exclusive: true,
  run: () => expireDueBills()
})
// Each instance deletes its own old log files
scheduleJob({
  name: 'logs.cleanup',
  everyMs: 24 * HOUR_MS,
  exclusive: false,
  run: async () => removeOldLogs()
})

const server = Bun.serve({
  port: config.port,
  reusePort: config.reusePort,
  // A request that sends nothing for this long is closed; Postgres's own limit (shorter) has
  // stopped its query by then. Demo regeneration lifts it for itself (routes/govt.ts).
  idleTimeout: config.requestTimeoutS,
  fetch: app.fetch
})
log.info('API listening', { port: server.port, env: config.appEnv, demoMode: config.demoMode })

// Prometheus's, on this process's own internal port (METRICS_PORT)
setProcessRole('api')
const metrics = serveMetrics()

let shuttingDown = false
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  log.info('Shutting down', { signal, inFlight: server.pendingRequests })
  // Not ready any more: the load balancer stops sending requests here
  markStopping()
  const grace = new Promise<'timeout'>((resolve) =>
    setTimeout(() => resolve('timeout'), config.shutdownGraceMs).unref()
  )
  // stop() stops accepting connections and resolves once the requests in flight are done
  const finished = await Promise.race([server.stop(false).then(() => 'done' as const), grace])
  if (finished === 'timeout') {
    log.warn('Requests still running after the grace period; closing them', {
      inFlight: server.pendingRequests
    })
    await server.stop(true)
  }
  await stopJobs()
  metrics?.stop()
  await closeDb()
  closeRedis()
  log.info('Stopped')
  await flushLogs()
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
