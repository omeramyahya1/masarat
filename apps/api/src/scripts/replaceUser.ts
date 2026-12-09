// Replacing the government admin or a platform operator with someone else, from the server's shell
// (production too):
//   bun run --filter @amd/api user:replace
//   bun run --filter @amd/api user:replace --role govt_admin|ops_admin|ops_dev \
//     --username … --phone … --name "…" [--approved-by "…"] --yes
//
// The current holder keeps their account and history, disabled and moved off the role (to a
// government agent's role, which gives an ops account no permissions), and signed out everywhere;
// the new holder gets a temporary password, printed once. Replacing the government admin is the
// Taxation Authority's decision: it asks for their approval (a reference, a letter's number, who
// approved), which is logged with the replacement.
import { parseArgs } from 'node:util'
import { cancel, confirm, intro, isCancel, outro, select, text } from '@clack/prompts'
import { USERNAME_PATTERN } from '@amd/shared/auth'
import { normalizeSudanPhone } from '@amd/shared/phone'
import { closeDb } from '../db'
import { log } from '../log'
import {
  SINGLE_HOLDER_ROLES,
  holderOf,
  replaceHolder,
  type AccountDetails,
  type SingleHolderRole
} from './accounts'

const LABELS: Record<SingleHolderRole, string> = {
  govt_admin: 'Government admin',
  ops_admin: 'Platform admin (ops.amd.gov.sd)',
  ops_dev: 'Developer (ops.amd.gov.sd)'
}

const isRole = (value: unknown): value is SingleHolderRole =>
  SINGLE_HOLDER_ROLES.includes(value as SingleHolderRole)

class Cancelled extends Error {}
const answer = <T>(value: T): Exclude<T, symbol> => {
  if (isCancel(value)) throw new Cancelled()
  return value as Exclude<T, symbol>
}

async function fail(message: string, interactive: boolean): Promise<never> {
  if (interactive) cancel(message)
  else console.error(message)
  await closeDb()
  process.exit(1)
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      role: { type: 'string' },
      username: { type: 'string' },
      phone: { type: 'string' },
      name: { type: 'string' },
      'approved-by': { type: 'string' },
      yes: { type: 'boolean' }
    }
  })
  const interactive = values.role === undefined
  if (interactive && !process.stdin.isTTY) {
    console.error(
      'No terminal to ask in: give --role govt_admin|ops_admin|ops_dev --username … --phone … ' +
        '--name "…" (--approved-by "…" for the government admin) --yes'
    )
    process.exit(1)
  }

  try {
    let role: SingleHolderRole
    let details: AccountDetails
    let approvedBy: string | undefined
    if (interactive) {
      intro('AMD: replace an account')
      role = answer(
        await select({
          message: 'Which role changes hands?',
          options: SINGLE_HOLDER_ROLES.map((r) => ({ value: r, label: LABELS[r] }))
        })
      )
    } else {
      if (!isRole(values.role)) await fail('--role is govt_admin, ops_admin or ops_dev', false)
      role = values.role as SingleHolderRole
    }

    // The account confirmed here is the one replaced: if the role changes hands meanwhile, it's
    // refused
    const holder = await holderOf(role)
    if (!holder) {
      await fail(
        `Nobody holds the ${role} role: create its account with user:create instead`,
        interactive
      )
    }
    const current = holder!

    if (interactive) {
      const username = answer(
        await text({
          message: 'New holder’s username',
          validate: (v) =>
            USERNAME_PATTERN.test((v ?? '').trim().toLowerCase())
              ? undefined
              : '3 to 32 lowercase letters, digits, dots or underscores'
        })
      )
      const phone = answer(
        await text({
          message: 'Their phone (a Sudanese mobile number, not the current holder’s)',
          validate: (v) =>
            normalizeSudanPhone(v ?? '') ? undefined : 'e.g. 0912345678 or +249912345678'
        })
      )
      const fullName = answer(
        await text({
          message: 'Their full name',
          validate: (v) => ((v ?? '').trim() ? undefined : 'Required')
        })
      )
      details = { username, phone, fullName }
      if (role === 'govt_admin') {
        approvedBy = answer(
          await text({
            message: 'The Taxation Authority’s approval (who approved it, and its reference)',
            validate: (v) => ((v ?? '').trim() ? undefined : 'Required for the government admin')
          })
        )
      }
      const sure = answer(
        await confirm({
          message:
            `Replace ${current.username} (${current.fullName}) as ${LABELS[role]} with ` +
            `${details.username}? ${current.username} is disabled and signed out.`
        })
      )
      if (!sure) await fail('Nothing changed', true)
    } else {
      details = {
        username: values.username ?? '',
        phone: values.phone ?? '',
        fullName: values.name ?? ''
      }
      approvedBy = values['approved-by']?.trim() || undefined
      if (role === 'govt_admin' && !approvedBy) {
        await fail(
          'Replacing the government admin needs the Taxation Authority’s approval: --approved-by "…"',
          false
        )
      }
      if (!values.yes) {
        await fail(`Add --yes to replace ${current.username} with ${details.username}`, false)
      }
    }

    const result = await replaceHolder(role, current.id, details)
    if (!result.ok) await fail(result.message, interactive)
    if (result.ok) {
      log.warn('Account replaced from the shell', {
        role,
        replaced: result.replaced,
        username: result.username,
        approvedBy
      })
      const lines = [
        `${result.replaced} is disabled and no longer ${LABELS[role]}.`,
        `Created ${result.username}. Temporary password: ${result.password}`,
        'They pick their own password at their first login.'
      ]
      if (interactive) outro(lines.join('\n'))
      else console.log(lines.join('\n'))
    }
  } catch (err) {
    if (err instanceof Cancelled) await fail('Nothing changed', interactive)
    throw err
  }
  await closeDb()
}
