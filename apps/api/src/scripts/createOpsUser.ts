// The platform's two operators (ops.masarat.com), from the server's shell. There is at most one of
// each (migration 0020):
//   bun run --filter @masarat/api ops:create-user admin <username> <phone> "<full name>"
//   bun run --filter @masarat/api ops:create-user dev <username> <phone> "<full name>"
// `admin` is the platform admin (business figures, the manifest fee, the settlement statement),
// `dev` the developer (the system's health). Prints a temporary password, replaced at the first
// login on masarat.com, which then opens ops.masarat.com.
//
// Like user:create-admin: production only creates an account nobody holds yet; development
// updates the existing one (see singleAccount.ts).
import { config } from '../config'
import { closeDb } from '../db'
import { createOrUpdateSingleAccount, type Outcome, type SingleAccount } from './singleAccount'

export const OPS_ACCOUNTS = {
  admin: {
    kind: 'ops',
    roleKey: 'ops_admin',
    label: 'platform admin',
    index: 'users_one_ops_admin_idx'
  },
  dev: { kind: 'ops', roleKey: 'ops_dev', label: 'developer', index: 'users_one_ops_dev_idx' }
} as const satisfies Record<string, SingleAccount>

export type OpsAccount = keyof typeof OPS_ACCOUNTS

export const isOpsAccount = (value: unknown): value is OpsAccount =>
  typeof value === 'string' && Object.hasOwn(OPS_ACCOUNTS, value)

export const createOrUpdateOpsUser = (
  which: OpsAccount,
  username: string,
  phone: string,
  fullName: string,
  production: boolean = config.production
): Promise<Outcome> =>
  createOrUpdateSingleAccount(OPS_ACCOUNTS[which], username, phone, fullName, production)

if (import.meta.main) {
  const [which, username, phone, ...name] = process.argv.slice(2)
  if (!isOpsAccount(which) || !username || !phone || name.length === 0) {
    console.error(
      'Usage: bun run --filter @masarat/api ops:create-user <admin|dev> <username> <phone> "<full name>"'
    )
    process.exit(1)
  }
  const outcome = await createOrUpdateOpsUser(which, username, phone, name.join(' '))
  // Shown before the connection closes: the account is saved, and its password must not be lost
  // if closing stalls
  if (!outcome.ok) console.error(outcome.message)
  else {
    console.log(
      `${outcome.action === 'created' ? 'Created' : 'Updated'} ${OPS_ACCOUNTS[which].label} ${outcome.username}`
    )
    console.log(`Temporary password: ${outcome.password}`)
  }
  await closeDb()
  if (!outcome.ok) process.exit(1)
}
