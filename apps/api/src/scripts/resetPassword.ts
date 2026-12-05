// The safety net when the government admin or a platform operator is locked out (a forgotten
// password, too many attempts on a password they can't recall):
//   bun run --filter @masarat/api user:reset-password
//   bun run --filter @masarat/api user:reset-password --role govt_admin|ops_admin|ops_dev --yes
// Nobody can reset these accounts from a portal: the government admin resets the other government
// accounts in Users, and a company admin their members in Team. It works in production too.
//
// The account gets a temporary password, replaced at its next login, and every session it has
// ends. A disabled account is refused (it stays disabled). The reset is logged.
import { parseArgs } from 'node:util'
import { cancel, confirm, intro, isCancel, outro, select } from '@clack/prompts'
import { closeDb } from '../db'
import { log } from '../log'
import { SINGLE_HOLDER_ROLES, holderOf, resetPassword, type SingleHolderRole } from './accounts'

const LABELS: Record<SingleHolderRole, string> = {
  govt_admin: 'Government admin',
  ops_admin: 'Platform admin (ops.masarat.com)',
  ops_dev: 'Developer (ops.masarat.com)'
}

const isRole = (value: unknown): value is SingleHolderRole =>
  SINGLE_HOLDER_ROLES.includes(value as SingleHolderRole)

if (import.meta.main) {
  const { values } = parseArgs({
    options: { role: { type: 'string' }, yes: { type: 'boolean' } }
  })
  const interactive = values.role === undefined
  if (interactive && !process.stdin.isTTY) {
    console.error('No terminal to ask in: give --role govt_admin|ops_admin|ops_dev --yes')
    process.exit(1)
  }
  if (!interactive && !isRole(values.role)) {
    console.error('--role is govt_admin, ops_admin or ops_dev')
    process.exit(1)
  }

  let role: SingleHolderRole
  if (interactive) {
    intro('Masarat: reset a password')
    const picked = await select({
      message: 'Whose password?',
      options: SINGLE_HOLDER_ROLES.map((r) => ({ value: r, label: LABELS[r] }))
    })
    if (isCancel(picked)) {
      cancel('Nothing changed')
      await closeDb()
      process.exit(1)
    }
    role = picked
  } else role = values.role as SingleHolderRole

  // The account confirmed here is the one reset: if the role changes hands meanwhile, it's refused
  const holder = await holderOf(role)
  if (!holder) {
    const message = `Nobody holds the ${role} role: nothing to reset`
    if (interactive) cancel(message)
    else console.error(message)
    await closeDb()
    process.exit(1)
  }
  if (interactive) {
    const sure = await confirm({
      message: `Reset ${holder.username}'s password (${holder.fullName})? They'll be signed out.`
    })
    if (isCancel(sure) || !sure) {
      cancel('Nothing changed')
      await closeDb()
      process.exit(1)
    }
  } else if (!values.yes) {
    console.error(`Add --yes to reset ${holder.username}'s password`)
    await closeDb()
    process.exit(1)
  }

  const result = await resetPassword(role, holder.id)
  if (!result.ok) {
    if (interactive) cancel(result.message)
    else console.error(result.message)
  } else {
    log.warn('Password reset from the shell', { role, username: result.username })
    const lines = [
      `Reset ${result.username}'s password`,
      `Temporary password: ${result.password}`,
      // Only the username's failures are forgotten: an address with 20 recent failures of its own
      // stays refused for up to 15 minutes, whoever signs in from it
      'If the login still says too many attempts, sign in from another address or wait 15 minutes.'
    ]
    if (interactive) outro(lines.join('\n'))
    else console.log(lines.join('\n'))
  }
  await closeDb()
  if (!result.ok) process.exit(1)
}
