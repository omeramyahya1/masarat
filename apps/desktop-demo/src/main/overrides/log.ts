// Replaces apps/api/src/log.ts: the same JSON lines and helpers, written to one file per day under
// <userData>/logs (and to stdout in development). No pino-roll: its worker thread doesn't survive
// bundling, and the app restarts often enough.
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import pino, { type Logger } from 'pino'
import { config } from '../../../../api/src/config'

type Fields = Record<string, unknown>

export const instance = process.env.INSTANCE_NAME || 'desktop'

const REDACT = [
  'password',
  'newPassword',
  'currentPassword',
  'temporaryPassword',
  'passwordHash',
  'token',
  'idNumber',
  'cookie',
  'authorization',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.temporaryPassword',
  '*.passwordHash',
  '*.token',
  '*.idNumber',
  '*.cookie',
  '*.authorization',
  'headers.cookie',
  'headers.authorization',
  'passengers[*].idNumber'
]

function streams(): pino.MultiStreamRes {
  const out: pino.StreamEntry[] = []
  if (process.env.ELECTRON_IS_PACKAGED !== 'true') {
    out.push({ level: 'trace', stream: pino.destination({ fd: 1, sync: false }) })
  }
  if (config.log.dir) {
    mkdirSync(config.log.dir, { recursive: true })
    const now = new Date()
    const two = (n: number): string => String(n).padStart(2, '0')
    const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
    const dest = join(config.log.dir, `api-${instance}.${day}.log`)
    out.push({ level: 'trace', stream: pino.destination({ dest, sync: false }) })
  }
  return pino.multistream(out)
}

export const rootLogger: Logger = pino(
  {
    level: config.log.level,
    base: { instance, env: config.appEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: REDACT, censor: '[redacted]' },
    serializers: { err: pino.stdSerializers.err }
  },
  streams()
)

const current = new AsyncLocalStorage<Logger>()

export const runWithLogger = <T>(logger: Logger, fn: () => T): T => current.run(logger, fn)
export const currentLogger = (): Logger => current.getStore() ?? rootLogger

function write(
  at: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  a?: unknown,
  b?: unknown
): void {
  const fields: Fields = {}
  for (const extra of [a, b]) {
    if (extra instanceof Error) fields.err = extra
    else if (extra && typeof extra === 'object') Object.assign(fields, extra)
    else if (extra !== undefined) fields.detail = extra
  }
  currentLogger()[at](fields, message)
}

export const log = {
  debug: (message: string, a?: unknown, b?: unknown): void => write('debug', message, a, b),
  info: (message: string, a?: unknown, b?: unknown): void => write('info', message, a, b),
  warn: (message: string, a?: unknown, b?: unknown): void => write('warn', message, a, b),
  error: (message: string, a?: unknown, b?: unknown): void => write('error', message, a, b)
}

export function removeOldLogs(now = Date.now()): number {
  const dir = config.log.dir
  if (!dir) return 0
  const cutoff = now - config.log.retentionDays * 24 * 60 * 60 * 1000
  let removed = 0
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0
  }
  for (const name of names) {
    if (!name.startsWith('api-') || !name.endsWith('.log')) continue
    const path = join(dir, name)
    try {
      if (statSync(path).mtimeMs < cutoff) {
        unlinkSync(path)
        removed++
      }
    } catch {
      // Already gone
    }
  }
  return removed
}

export const flushLogs = (): Promise<void> =>
  new Promise((resolve) => rootLogger.flush(() => resolve()))
