// Before each end-to-end run: a fresh masarat_e2e database, migrated as the owner, with the API's
// role allowed to log in, and the platform's two ops accounts (made from the shell in a real
// deployment) with known passwords. The API then seeds the demo data at startup (demo mode), so
// every run starts from the same data.
import postgres from 'postgres'
import { E2E, OPS_PASSWORD } from '../env'

const owner = new URL(E2E.migrationDatabaseUrl)
const database = owner.pathname.slice(1)
if (!database.includes('e2e'))
  throw new Error(`Refusing to reset "${database}": not an e2e database`)
const admin = postgres({ ...parse(owner), database: 'postgres', onnotice: () => {} })
await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
await admin.unsafe(`CREATE DATABASE "${database}"`)
await admin.end()

// The API's migrations, run the way `bun run db:migrate` does
const proc = Bun.spawn(['bun', 'src/db/migrate.ts'], {
  cwd: new URL('../../apps/api/', import.meta.url).pathname,
  env: { ...process.env, ...E2E.apiEnv },
  stdout: 'inherit',
  stderr: 'inherit'
})
if ((await proc.exited) !== 0) throw new Error('Migrating the e2e database failed')

// The platform admin and the developer (tests/support.ts names them), ready to log in
const db = postgres({ ...parse(owner), database, onnotice: () => {} })
const hash = await Bun.password.hash(OPS_PASSWORD, { algorithm: 'argon2id' })
for (const [username, key, phone, name] of [
  ['platform.admin', 'ops_admin', '+249129990001', 'Platform Admin'],
  ['platform.dev', 'ops_dev', '+249129990002', 'Platform Developer']
]) {
  await db`
    INSERT INTO users (username, password_hash, kind, full_name, phone, role_id)
    SELECT ${username}, ${hash}, 'ops', ${name}, ${phone}, id
    FROM roles WHERE company_id IS NULL AND key = ${key}`
}
await db.end()

function parse(url: URL): postgres.Options<Record<string, never>> {
  return {
    host: url.hostname,
    port: Number(url.port),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password)
  }
}
