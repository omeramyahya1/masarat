// Imported first by the main process, before any API module: the API reads its settings from the
// environment when its config module loads, and uses two of Bun's built-ins that Node lacks.
import { app } from 'electron'
import { randomBytes } from 'crypto'
import { createReadStream } from 'fs'
import { join } from 'path'
import { Readable } from 'stream'
import { argon2id, argon2Verify } from 'hash-wasm'
import { PORTS, URLS } from './ports'

// Everything the demo keeps (the database, attachments, exports, logs) lives here
export const dataDir = app.getPath('userData')

// The API in demo mode on this machine (apps/api/src/config.ts). Production settings never
// apply: the database, Redis and storage modules are the desktop's own (src/main/overrides).
Object.assign(process.env, {
  APP_ENV: 'development',
  DEMO_MODE: 'true',
  // Sudan time for the API, the database session and (inherited) the window's pages
  TZ: 'Africa/Khartoum',
  PORT: String(PORTS.api),
  SITE_URL: URLS.site,
  OWNER_URL: URLS.owner,
  GOVT_URL: URLS.govt,
  OPS_URL: URLS.ops,
  STORAGE_DIR: join(dataDir, 'storage'),
  LOG_DIR: join(dataDir, 'logs'),
  LOG_LEVEL: 'info',
  LOG_PRETTY: 'false'
})
for (const name of ['COOKIE_DOMAIN', 'TRUST_PROXY', 'EXPORT_CONCURRENCY', 'INSTANCE_NAME']) {
  delete process.env[name]
}
process.env.INSTANCE_NAME = 'desktop'
// A packaged app has no console to log to (src/main/overrides/log.ts)
process.env.ELECTRON_IS_PACKAGED = String(app.isPackaged)

// Bun.password (argon2id, services/auth.ts) and Bun.file(…).stream() (the export ZIP, in
// services/exports.ts), in WASM and Node streams. Hashes are standard PHC strings.
const bunShim = {
  password: {
    hash: (password: string): Promise<string> =>
      argon2id({
        password,
        salt: randomBytes(16),
        parallelism: 1,
        iterations: 2,
        memorySize: 19_456,
        hashLength: 32,
        outputType: 'encoded'
      }),
    verify: (password: string, hash: string): Promise<boolean> => argon2Verify({ password, hash })
  },
  file: (path: string) => ({
    stream: (): ReadableStream<Uint8Array> =>
      Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>
  })
}
const globals = globalThis as unknown as Record<string, unknown>
globals.Bun ??= bunShim
