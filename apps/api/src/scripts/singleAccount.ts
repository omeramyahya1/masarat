// An account of a role only one person may hold, made from the server's shell: the government admin
// (user:create-admin) and the platform's two operators (ops:create-user). Each role has a unique
// index that keeps it to one user (migrations 0010 and 0020).
//
// The account gets a temporary password, which its owner replaces at their first login.
// In production (APP_ENV=production) it is only created when nobody holds the role: replacing that
// person means taking the role from them by hand first (docs/deployment). In development it
// upserts: the holder gets the given username, phone and name, a new temporary password, is
// enabled again and is signed out everywhere.
import { and, eq, isNull, ne } from 'drizzle-orm'
import { USERNAME_PATTERN } from '@masarat/shared/auth'
import type { BuiltinRoleKey } from '@masarat/shared/permissions'
import { getDb, isUniqueViolation, roles, sessions, users } from '../db'
import { accountPhone, hashPassword, isPhoneConflict, phoneTaken } from '../services/auth'
import { temporaryPassword } from '../services/members'

export type Outcome =
  | { ok: true; action: 'created' | 'updated'; username: string; password: string }
  | { ok: false; message: string }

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

  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)

  if (!existing) {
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
        'the role from them by hand first (a database change by the operator), then run this again.'
    }
  }

  // Development: the existing holder takes the given details
  const [clash] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(ne(users.id, existing.id), eq(users.username, username)))
    .limit(1)
  if (clash) return { ok: false, message: 'Not updated: username_taken' }
  const [phoneClash] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(ne(users.id, existing.id), eq(users.phone, phone)))
    .limit(1)
  if (phoneClash) return { ok: false, message: 'Not updated: phone_taken' }

  // The new password and the sign-out everywhere together: a failure leaves neither, so the
  // command can simply be run again. The holder is locked first: one removed meanwhile is reported,
  // not given a password that was never saved.
  try {
    const updated = await db.transaction(async (tx) => {
      const [holder] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, existing.id), eq(users.roleId, role.id)))
        .for('update')
      if (!holder) return false
      await tx
        .update(users)
        .set({
          username,
          phone,
          fullName,
          passwordHash,
          mustChangePassword: true,
          disabledAt: null
        })
        .where(eq(users.id, holder.id))
      await tx.delete(sessions).where(eq(sessions.userId, holder.id))
      return true
    })
    if (!updated)
      return { ok: false, message: `Not updated: the ${account.label} changed meanwhile` }
  } catch (error) {
    // Taken by another account since the checks above
    if (isPhoneConflict(error)) return { ok: false, message: 'Not updated: phone_taken' }
    if (isUniqueViolation(error, 'users_username_unique'))
      return { ok: false, message: 'Not updated: username_taken' }
    throw error
  }
  return { ok: true, action: 'updated', username, password }
}
