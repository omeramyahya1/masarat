import postgres from 'postgres'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema'
import { config } from '../config'

export type AppDatabase = PostgresJsDatabase<typeof schema>

// A connection pool with the given statement timeout (ms; 0 = none). Postgres stops a query that
// runs longer, instead of letting it run on after the request that asked for it has given up.
function openPool(url: string, statementTimeoutMs: number, max: number): postgres.Sql {
  return postgres(url, {
    max,
    // Notices ("already exists, skipping" from migrations, …) are informational only
    onnotice: () => {},
    connection: { TimeZone: config.timeZone, statement_timeout: statementTimeoutMs }
  })
}

// One connection pool per process, opened on first use, with the API's statement timeout.
// Migrations are a separate deploy step (`bun run db:migrate`), so the API never changes the
// schema while serving requests.
let client: postgres.Sql | null = null
let database: AppDatabase | null = null

export function getDb(): AppDatabase {
  if (!database) {
    client = openPool(config.databaseUrl, config.statementTimeoutMs, config.dbPoolMax)
    database = drizzle(client, { schema })
  }
  return database
}

// Reads that may run on a read replica (REPLICA_DATABASE_URL): the platform operators' figures and
// the revenue statement, which read only aggregates and finished bills, so a replica's lag of a few
// seconds doesn't matter. Without a replica it's the primary's pool.
let replicaClient: postgres.Sql | null = null
let replica: AppDatabase | null = null

export function getReadDb(): AppDatabase {
  if (!config.replicaDatabaseUrl) return getDb()
  if (!replica) {
    replicaClient = openPool(config.replicaDatabaseUrl, config.statementTimeoutMs, config.dbPoolMax)
    replica = drizzle(replicaClient, { schema })
  }
  return replica
}

// Whether reads go to a replica
export const hasReadReplica = (): boolean => config.replicaDatabaseUrl !== null

export async function closeDb(): Promise<void> {
  const open = [client, replicaClient]
  client = null
  database = null
  replicaClient = null
  replica = null
  await Promise.all(open.map((pool) => pool?.end()))
}

// A single connection as the owner (MIGRATION_DATABASE_URL) without a statement timeout, for work
// that changes the schema or is long by nature: migrations (an index on a big table), bulk
// seeding, the tests' setup. Close it when done.
export function openUnlimitedDb(): { db: AppDatabase; close: () => Promise<void> } {
  const pool = openPool(config.migrationDatabaseUrl, 0, 1)
  return { db: drizzle(pool, { schema }), close: () => pool.end() }
}

export { schema }
