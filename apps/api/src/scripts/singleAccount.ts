// An account of a role only one person may hold, made from the server's shell: the government admin
// and the platform's two operators (user:create, and its older forms user:create-admin and
// ops:create-user). Each role has a unique index that keeps it to one user (migrations 0010 and
// 0020).
//
// The account gets a temporary password, which its owner replaces at their first login.
// In production (APP_ENV=production) it is only created when nobody holds the role, and refused
// otherwise: replacing that person means taking the role from them by hand first (CLAUDE.md). In
// development it only updates: the holder gets the given username, phone and name, a new temporary
// password, is enabled again and is signed out everywhere. A development database gets its accounts
// from the demo data (DEMO_MODE=true), or accounts:restore-trial.
import { and, eq, isNull } from 'drizzle-orm'
import { USERNAME_PATTERN } from '@masarat/shared/auth'
import type { BuiltinRoleKey } from '@masarat/shared/permissions'
import { getDb, isUniqueViolation, roles, users } from '../db'
import { accountPhone, hashPassword, isPhoneConflict, phoneTaken } from '../services/auth'
import { temporaryPassword } from '../services/members'
import { updateAccount, type Outcome } from './accounts'

export type { Outcome } from './accounts'
export interface SingleAccount {
  kind: 'govt' | 'ops'
  roleKey: BuiltinRoleKey
  // How the messages name it ("government admin", "platform admin", …)
  label: string
  // The unique index that keeps the role to one user
  index: string
}

export async function createOrUpdateSingleAccount(
  account: SingleAccount,
  usernameInput: string,
  phoneInput: string,
  fullNameInput: string,
  // Production refuses to replace the holder (a parameter so the tests can say which)
  production: boolean
): Promise<Outcome> {
  const db = getDb()
  const username = usernameInput.trim().toLowerCase()
  const fullName = fullNameInput.trim()
  if (!USERNAME_PATTERN.test(username)) return { ok: false, message: 'Not saved: invalid_username' }
  if (!fullName) return { ok: false, message: 'Not saved: missing_fields' }
  const phone = accountPhone(phoneInput)
  if (!phone) return { ok: false, message: 'Not saved: invalid_phone' }

  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(isNull(roles.companyId), eq(roles.key, account.roleKey)))
    .limit(1)
  if (!role) return { ok: false, message: `The ${account.label} role is missing: run db:migrate` }
  const [existing] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.roleId, role.id))
    .limit(1)

  if (!existing) {
    if (!production) {
      return {
        ok: false,
        message:
          `No ${account.label} to update. In development this only updates the existing ` +
          'accounts: start the API with DEMO_MODE=true, or run accounts:restore-trial, to make the ' +
          'trial ones.'
      }
    }
    const password = temporaryPassword()
    const passwordHash = await hashPassword(password)
    if (await phoneTaken(phone)) return { ok: false, message: 'Not created: phone_taken' }
    try {
      const [created] = await db
        .insert(users)
        .values({
          kind: account.kind,
          roleId: role.id,
          username,
          fullName,
          phone,
          passwordHash,
          mustChangePassword: true
        })
        .onConflictDoNothing({ target: users.username })
        .returning({ id: users.id })
      if (!created) return { ok: false, message: 'Not created: username_taken' }
    } catch (error) {
      if (isPhoneConflict(error)) return { ok: false, message: 'Not created: phone_taken' }
      // Someone else was made at the same moment
      if (isUniqueViolation(error, account.index))
        return { ok: false, message: `Not created: a ${account.label} already exists` }
      throw error
    }
    return { ok: true, action: 'created', username, password }
  }

  if (production) {
    return {
      ok: false,
      message:
        `A ${account.label} already exists (${existing.username}). There can only be one: take ` +
        'the role from them by hand first (CLAUDE.md shows the SQL), then run this again.'
    }
  }

  // Development: the existing holder takes the given details
  return updateAccount(existing.id, { username, phone, fullName }, role.id)
}
