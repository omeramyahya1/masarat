// Starts the system inside the app, as apps/api/src/index.ts and src/exportWorker.ts start it on a
// server: opens and migrates the database, seeds the demo data, schedules the background jobs and
// the export worker, then serves the API and the four web apps on localhost (src/main/ports.ts).
import { createServer, type Server } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { serve } from '@hono/node-server'
import { app as electronApp } from 'electron'
import { dataDir } from './runtime'
import { PORTS, WEB_APP_FOLDERS, type WebApp } from './ports'
import { initDb, closeDb } from './overrides/db'
import { app } from '../../../api/src/app'
import { config } from '../../../api/src/config'
import { flushLogs, log, removeOldLogs } from '../../../api/src/log'
import { sweepUnusedUploads } from '../../../api/src/services/documents'
import { ensureDemoData } from '../../../api/src/services/demoData'
import { markStopping } from '../../../api/src/services/health'
import { scheduleJob, stopJobs } from '../../../api/src/services/jobs'
import { nightlyArchive } from '../../../api/src/services/archive'
import { expireDueBills } from '../../../api/src/services/billExpiry'
import { nightlyDashboardAggregate } from '../../../api/src/services/dashboardFacts'
import { purgeExpired } from '../../../api/src/services/sessions'
import { startQueuedExports, sweepExportFiles } from '../../../api/src/services/exportWorker'

const HOUR_MS = 60 * 60 * 1000

// What the packaged app carries in out/ (see electron.vite.config.ts and scripts/build-web.ts)
const outDir = (): string => resolve(electronApp.getAppPath(), 'out')

// Asked to step through the startup (the splash window shows it)
export type StartupStep = 'database' | 'demo' | 'serving'

export async function startSystem(onStep: (step: StartupStep) => void): Promise<void> {
  onStep('database')
  await initDb({
    dataDir: join(dataDir, 'pgdata'),
    migrationsFolder: join(outDir(), 'drizzle'),
    timeZone: config.timeZone,
    onReset: (err) => log.warn('The demo database could not be opened; recreating it', err)
  })

  // Seeds the demo companies once (a year of trips); later starts find them and skip
  onStep('demo')
  await ensureDemoData()

  scheduleJob({ name: 'sessions.purge', everyMs: HOUR_MS, exclusive: true, run: purgeExpired })
  scheduleJob({
    name: 'uploads.sweep',
    everyMs: 24 * HOUR_MS,
    exclusive: true,
    run: sweepUnusedUploads
  })
  scheduleJob({ name: 'trips.archive', everyMs: HOUR_MS, exclusive: true, run: nightlyArchive })
  scheduleJob({
    name: 'dashboard.aggregate',
    everyMs: HOUR_MS,
    exclusive: true,
    run: nightlyDashboardAggregate
  })
  scheduleJob({
    name: 'bills.expire',
    everyMs: 5 * 60 * 1000,
    exclusive: true,
    run: () => expireDueBills()
  })
  scheduleJob({
    name: 'exports.sweep',
    everyMs: 10 * 60 * 1000,
    exclusive: false,
    run: () => sweepExportFiles()
  })
  scheduleJob({
    name: 'logs.cleanup',
    everyMs: 24 * HOUR_MS,
    exclusive: false,
    run: async () => removeOldLogs()
  })
  startExportWorker()

  onStep('serving')
  await serveAll()
  log.info('Desktop demo ready', { ports: PORTS })
}

// The export worker, in this process: takes queued exports every second
let exportTimer: ReturnType<typeof setInterval> | null = null
const exportRuns = new Set<Promise<void>>()
function startExportWorker(): void {
  let claiming = false
  exportTimer = setInterval(() => {
    if (claiming) return
    claiming = true
    startQueuedExports({
      onStart: (run) => {
        exportRuns.add(run)
        void run.finally(() => exportRuns.delete(run))
      }
    })
      .catch((err) => log.error('Could not take queued exports', err))
      .finally(() => (claiming = false))
  }, 1000)
}

const servers: Server[] = []

// Resolves once the server listens; rejects with EADDRINUSE when its port is taken
function listen(server: Server, port: number): Promise<void> {
  return new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail)
      done()
    })
  })
}

async function serveAll(): Promise<void> {
  const api = serve({ fetch: app.fetch, port: PORTS.api, hostname: '127.0.0.1' }) as Server
  servers.push(api)
  await new Promise<void>((done, fail) => {
    if (api.listening) return done()
    api.once('listening', () => done())
    api.once('error', fail)
  })
  for (const web of Object.keys(WEB_APP_FOLDERS) as WebApp[]) {
    const server = createServer((req, res) => serveStatic(web, req.url ?? '/', res))
    servers.push(server)
    await listen(server, PORTS[web])
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8'
}

// A web app's built files, with every other path answered by its index.html (the apps route in
// the browser), as the static host does in production
function serveStatic(web: WebApp, url: string, res: import('node:http').ServerResponse): void {
  const root = join(outDir(), 'web', web)
  let pathname = '/'
  try {
    pathname = decodeURIComponent(new URL(url, 'http://localhost').pathname)
  } catch {
    // A malformed URL gets the app
  }
  let file = resolve(root, `.${pathname}`)
  const isFile = (path: string): boolean => {
    try {
      return statSync(path).isFile()
    } catch {
      return false
    }
  }
  if (!file.startsWith(root + sep) || !isFile(file)) file = join(root, 'index.html')
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  const hashed = file.includes(`${sep}assets${sep}`)
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  })
  createReadStream(file).pipe(res)
}

// Stops taking requests, lets the jobs and exports end, and closes the database (its writes are
// flushed on close)
export async function stopSystem(): Promise<void> {
  markStopping()
  if (exportTimer) clearInterval(exportTimer)
  for (const server of servers) server.close()
  await Promise.race([
    Promise.allSettled([...exportRuns]),
    new Promise((done) => setTimeout(done, 5_000))
  ])
  await stopJobs()
  await closeDb()
  await flushLogs()
}
