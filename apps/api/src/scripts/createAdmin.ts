// The government admin, from the server's shell. There is exactly one (migration 0010):
//   bun run --filter @masarat/api user:create-admin <username> <phone> "<full name>"
// Prints a temporary password, which the admin replaces at their first login. The admin then
// creates the other government accounts from the Government portal (Users).
//
// In production (APP_ENV=production, which deployment uses) it only creates the admin when there
// is none: replacing the admin means removing the current one by hand first (docs/deployment). In
// development it upserts (see singleAccount.ts).
import { config } from '../config'
import { closeDb } from '../db'
import { createOrUpdateSingleAccount, type Outcome } from './singleAccount'

export const GOVT_ADMIN = {
  kind: 'govt',
  roleKey: 'govt_admin',
  label: 'government admin',
  index: 'users_one_govt_admin_idx'
} as const

export const createOrUpdateAdmin = (
  username: string,
  phone: string,
  fullName: string,
  production: boolean = config.production
): Promise<Outcome> =>
  createOrUpdateSingleAccount(GOVT_ADMIN, username, phone, fullName, production)

if (import.meta.main) {
  const [username, phone, ...name] = process.argv.slice(2)
  if (!username || !phone || name.length === 0) {
    console.error(
      'Usage: bun run --filter @masarat/api user:create-admin <username> <phone> "<full name>"'
    )
    process.exit(1)
  }
  const outcome = await createOrUpdateAdmin(username, phone, name.join(' '))
  // Shown before the connection closes: the account is saved, and its password must not be lost
  // if closing stalls
  if (!outcome.ok) console.error(outcome.message)
  else {
    console.log(
      `${outcome.action === 'created' ? 'Created' : 'Updated'} government admin ${outcome.username}`
    )
    console.log(`Temporary password: ${outcome.password}`)
  }
  await closeDb()
  if (!outcome.ok) process.exit(1)
}
