// The government's and the platform's accounts from the server's shell:
//   bun run --filter @masarat/api user:create
//
// It asks with choices to pick (arrow keys and Enter):
// - In development, which existing government or platform account to update (the trial accounts
//   first), then its username, phone and full name, each prefilled (Enter keeps it). The account
//   gets a new temporary password, is enabled again and signed out everywhere. It never creates
//   one: a development database gets them from the demo data, or accounts:restore-trial.
// - In production (APP_ENV=production), which role to fill: the government admin, the platform
//   admin or the developer, then the details. It creates the account when nobody holds the role,
//   and refuses when someone does (there is one of each; CLAUDE.md shows how to replace one).
//
// Without a terminal (a deploy script), the same works with flags:
//   user:create --role govt_admin|ops_admin|ops_dev --username … --phone … --name "…"
//   user:create --account <username> --username … --phone … --name "…"   (development)
// Prints the temporary password, which the account's owner replaces at their first login.
import { parseArgs } from 'node:util'
import { cancel, intro, isCancel, log, outro, select, text } from '@clack/prompts'
import { normalizeSudanPhone } from '@masarat/shared/phone'
import { USERNAME_PATTERN } from '@masarat/shared/auth'
import { config } from '../config'
import { closeDb } from '../db'
import { listManagedAccounts, updateAccount, type ManagedAccount, type Outcome } from './accounts'
import { GOVT_ADMIN } from './createAdmin'
import { OPS_ACCOUNTS } from './createOpsUser'
import { createOrUpdateSingleAccount, type SingleAccount } from './singleAccount'

const ROLES: Record<string, SingleAccount> = {
  govt_admin: GOVT_ADMIN,
  ops_admin: OPS_ACCOUNTS.admin,
  ops_dev: OPS_ACCOUNTS.dev
}

class Cancelled extends Error {}

// A prompt's answer, or out when the user presses Ctrl+C / Escape
function answer<T>(value: T): Exclude<T, symbol> {
  if (isCancel(value)) throw new Cancelled()
  return value as Exclude<T, symbol>
}

interface Details {
  username: string
  phone: string
  fullName: string
}

// The three details, each prefilled with the current value (Enter keeps it)
async function askDetails(current?: Details): Promise<Details> {
  const username = answer(
    await text({
      message: 'Username',
      initialValue: current?.username,
      validate: (value) =>
        USERNAME_PATTERN.test((value ?? '').trim().toLowerCase())
          ? undefined
          : '3 to 32 lowercase letters, digits, dots or underscores'
    })
  )
  const phone = answer(
    await text({
      message: 'Phone (a Sudanese mobile number)',
      initialValue: current?.phone,
      validate: (value) =>
        normalizeSudanPhone(value ?? '') ? undefined : 'e.g. 0912345678 or +249912345678'
    })
  )
  const fullName = answer(
    await text({
      message: 'Full name',
      initialValue: current?.fullName,
      validate: (value) => ((value ?? '').trim() ? undefined : 'Required')
    })
  )
  return { username, phone, fullName }
}

const describe = (a: ManagedAccount): string =>
  `${a.username} · ${a.fullName} · ${a.roleKey ?? '?'}${a.trial ? ' · trial' : ''}${a.disabled ? ' · disabled' : ''}`

async function interactive(): Promise<Outcome> {
  intro(config.production ? 'Masarat: create an account' : 'Masarat: update an account')
  if (config.production) {
    const role = answer(
      await select({
        message: 'Which account?',
        options: [
          { value: 'govt_admin', label: 'Government admin' },
          { value: 'ops_admin', label: 'Platform admin (ops.masarat.com)' },
          { value: 'ops_dev', label: 'Developer (ops.masarat.com)' }
        ]
      })
    )
    const details = await askDetails()
    return createOrUpdateSingleAccount(
      ROLES[role],
      details.username,
      details.phone,
      details.fullName,
      true
    )
  }

  const accounts = await listManagedAccounts()
  if (accounts.length === 0) {
    return {
      ok: false,
      message:
        'No government or platform account to update. Start the API with DEMO_MODE=true, or run ' +
        'accounts:restore-trial, to make the trial ones.'
    }
  }
  const id = answer(
    await select({
      message: 'Which account?',
      options: accounts.map((a) => ({ value: a.id, label: describe(a) }))
    })
  )
  const account = accounts.find((a) => a.id === id)!
  log.info('Enter keeps a value as it is. The account gets a new temporary password.')
  return updateAccount(account.id, await askDetails(account))
}

async function withFlags(flags: Record<string, string | undefined>): Promise<Outcome> {
  const { role, account, username, phone, name } = flags
  if (!username || !phone || !name) {
    return { ok: false, message: 'Give --username, --phone and --name' }
  }
  if (account) {
    if (config.production) return { ok: false, message: '--account only works in development' }
    const found = (await listManagedAccounts()).find((a) => a.username === account)
    if (!found) return { ok: false, message: `No government or platform account ${account}` }
    return updateAccount(found.id, { username, phone, fullName: name })
  }
  if (!role || !Object.hasOwn(ROLES, role)) {
    return { ok: false, message: 'Give --role govt_admin, ops_admin or ops_dev (or --account)' }
  }
  return createOrUpdateSingleAccount(ROLES[role], username, phone, name, config.production)
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      role: { type: 'string' },
      account: { type: 'string' },
      username: { type: 'string' },
      phone: { type: 'string' },
      name: { type: 'string' }
    }
  })
  const flagged = Object.values(values).some((v) => v !== undefined)
  let outcome: Outcome
  try {
    if (flagged) outcome = await withFlags(values)
    else if (!process.stdin.isTTY) {
      outcome = {
        ok: false,
        message: 'No terminal to ask in: give the flags (see the file header)'
      }
    } else outcome = await interactive()
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error
    cancel('Nothing changed')
    await closeDb()
    process.exit(1)
  }
  // Shown before the connection closes: the account is saved, and its password must not be lost
  // if closing stalls
  if (!outcome.ok) {
    if (flagged || !process.stdin.isTTY) console.error(outcome.message)
    else cancel(outcome.message)
  } else {
    const lines = [
      `${outcome.action === 'created' ? 'Created' : 'Updated'} ${outcome.username}`,
      `Temporary password: ${outcome.password}`
    ]
    if (flagged) console.log(lines.join('\n'))
    else outro(lines.join('\n'))
  }
  await closeDb()
  if (!outcome.ok) process.exit(1)
}
