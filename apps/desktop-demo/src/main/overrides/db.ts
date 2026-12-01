// Replaces apps/api/src/db/client.ts: the database is PGlite (Postgres compiled to WASM, running in
// this process) instead of a Postgres server, with the same migrations and the same schema. Three
// differences from postgres.js are bridged so the services run unchanged:
//
// - `execute()` answers the rows as an array (postgres.js's shape), not `{ rows, … }`.
// - int8 values stay strings, as postgres.js leaves them.
// - PGlite has one connection: a query sent outside a transaction waits until it ends. A service
//   that queries `getDb()` while its own transaction is open (fine with a pool) would wait for
//   ever, so inside a transaction `getDb()` answers that transaction.
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, rmSync } from 'node:fs'
import { PGlite, types } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { PglitePreparedQuery } from 'drizzle-orm/pglite/session'
import * as schema from '../../../../api/src/db/schema'

export type AppDatabase = PgliteDatabase<typeof schema>

interface RawResult {
  rows: unknown[]
  affectedRows?: number
  fields?: unknown
}

// Raw queries (execute, and writes without returning) come back as postgres.js's row list
type Execute = (this: PglitePreparedQuery<never>, ...args: unknown[]) => Promise<unknown>
const proto = PglitePreparedQuery.prototype as unknown as { execute: Execute }
const originalExecute = proto.execute
proto.execute = async function (...args) {
  const result = await originalExecute.apply(this, args)
  if (result && !Array.isArray(result) && Array.isArray((result as RawResult).rows)) {
    const { rows, affectedRows, fields } = result as RawResult
    return Object.assign(rows, { count: affectedRows ?? rows.length, rows, affectedRows, fields })
  }
  return result
}

let client: PGlite | null = null
let root: AppDatabase | null = null
let database: AppDatabase | null = null
const transactions = new AsyncLocalStorage<AppDatabase>()

// The database, or the transaction open in this async context (see above)
function dispatching(db: AppDatabase): AppDatabase {
  return new Proxy(db, {
    get(target, prop) {
      const active = transactions.getStore() ?? target
      if (prop === 'transaction') {
        return (run: (tx: AppDatabase) => Promise<unknown>, config?: unknown) =>
          (active.transaction as (...a: unknown[]) => Promise<unknown>)(
            (tx: AppDatabase) => transactions.run(tx, () => run(tx)),
            config
          )
      }
      const value = Reflect.get(active, prop, active)
      return typeof value === 'function' ? value.bind(active) : value
    }
  })
}

async function open(dataDir: string, migrationsFolder: string, timeZone: string): Promise<void> {
  const pg = await PGlite.create({
    dataDir,
    extensions: { pg_trgm },
    // Writes are flushed lazily: much faster, and a damaged demo database is simply recreated
    relaxedDurability: true,
    parsers: { [types.INT8]: (value: string) => value }
  })
  try {
    await pg.exec(`SET TIME ZONE '${timeZone.replace(/'/g, '')}'`)
    const db = drizzle(pg, { schema })
    await migrate(db, { migrationsFolder })
    client = pg
    root = db
    database = dispatching(db)
  } catch (err) {
    await pg.close().catch(() => {})
    throw err
  }
}

// Opens the demo database and brings it up to date. A database that can't be opened or migrated
// (damaged, or from a build whose migrations were rebased) is demo data: it's recreated.
export async function initDb(options: {
  dataDir: string
  migrationsFolder: string
  timeZone: string
  onReset?: (err: unknown) => void
}): Promise<void> {
  try {
    await open(options.dataDir, options.migrationsFolder, options.timeZone)
  } catch (err) {
    if (!existsSync(options.dataDir)) throw err
    options.onReset?.(err)
    rmSync(options.dataDir, { recursive: true, force: true })
    await open(options.dataDir, options.migrationsFolder, options.timeZone)
  }
}

export function getDb(): AppDatabase {
  if (!database) throw new Error('The demo database is not open yet')
  return database
}

// No replica on the desktop: reads go to the one database
export const getReadDb = (): AppDatabase => getDb()
export const hasReadReplica = (): boolean => false

export async function closeDb(): Promise<void> {
  const open = client
  client = null
  root = null
  database = null
  await open?.close()
}

// The same database: PGlite has no separate owner connection or statement timeout
export function openUnlimitedDb(): { db: AppDatabase; close: () => Promise<void> } {
  return { db: getDb(), close: async () => {} }
}

// Whether the database is open (the readiness check)
export const isDbOpen = (): boolean => root !== null

export { schema }
