// The government's and the platform's accounts as the server's shell manages them (user:create,
// user:reset-password, accounts:restore-trial). Company accounts are their admins' business, in
// the Company portal.
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { USERNAME_PATTERN } from '@amd/shared/auth'
import { DEMO_GOVT_ACCOUNTS, DEMO_OPS_ACCOUNTS } from '@amd/shared/demo'
import type { BuiltinRoleKey } from '@amd/shared/permissions'
import {
  chargeChanges,
  companyReviews,
  getDb,
  loginAttempts,
  isUniqueViolation,
  pricingChanges,
  roles,
  sessions,
  supportTickets,
  tripDecisions,
  tripReports,
  users
} from '../db'
import { accountPhone, hashPassword, isPhoneConflict } from '../services/auth'
import { temporaryPassword } from '../services/members'

export type Outcome =
  | { ok: true; action: 'created' | 'updated'; username: string; password: string }
  | { ok: false; message: string }

export interface ManagedAccount {
  id: number
  username: string
  fullName: string
  phone: string
  kind: 'govt' | 'ops'
  roleKey: BuiltinRoleKey | null
  disabled: boolean
  // One of the trial accounts (DEMO_GOVT_ACCOUNTS, DEMO_OPS_ACCOUNTS)
  trial: boolean
}

// The trial accounts, in the order the login page lists them
export const TRIAL_ACCOUNTS = [
  ...DEMO_GOVT_ACCOUNTS.map((a) => ({ ...a, kind: 'govt' as const })),
  ...DEMO_OPS_ACCOUNTS.map((a) => ({ ...a, kind: 'ops' as const }))
]
const TRIAL_USERNAMES = TRIAL_ACCOUNTS.map((a) => a.username)

// The roles only the server's shell gives, and the ones it may reset the password of: one holder
// each (unique indexes, migrations 0010 and 0020)
export const SINGLE_HOLDER_ROLES = ['govt_admin', 'ops_admin', 'ops_dev'] as const
export type SingleHolderRole = (typeof SINGLE_HOLDER_ROLES)[number]

// Every government and platform account, the trial ones first
export async function listManagedAccounts(): Promise<ManagedAccount[]> {
  const rows = await getDb()
    .select({
      id: users.id,
      username: users.username,
      fullName: users.fullName,
      phone: users.phone,
      kind: users.kind,
      roleKey: roles.key,
      disabledAt: users.disabledAt
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(inArray(users.kind, ['govt', 'ops']))
    .orderBy(users.id)
  const order = (username: string): number => {
    const i = TRIAL_USERNAMES.indexOf(username)
    return i === -1 ? TRIAL_USERNAMES.length : i
  }
  return rows
    .map(({ disabledAt, kind, ...row }) => ({
      ...row,
      kind: kind as 'govt' | 'ops',
      disabled: disabledAt !== null,
      trial: TRIAL_USERNAMES.includes(row.username)
    }))
    .sort((a, b) => order(a.username) - order(b.username))
}

export interface AccountDetails {
  username: string
  phone: string
  fullName: string
}

// The details as they'd be stored, or why they can't be
function cleanDetails(
  input: AccountDetails
): { ok: true; details: AccountDetails } | { ok: false; message: string } {
  const username = input.username.trim().toLowerCase()
  const fullName = input.fullName.trim()
  if (!USERNAME_PATTERN.test(username)) return { ok: false, message: 'invalid_username' }
  if (!fullName) return { ok: false, message: 'missing_fields' }
  const phone = accountPhone(input.phone)
  if (!phone) return { ok: false, message: 'invalid_phone' }
  return { ok: true, details: { username, phone, fullName } }
}

// Development: an existing government or platform account takes new details and a new temporary
// password, is enabled again and signed out everywhere. Its role and history stay. With `roleId`,
// only while it still holds that role (a caller that picked it as a role's holder).
export async function updateAccount(
  userId: number,
  input: AccountDetails,
  roleId?: number
): Promise<Outcome> {
  const cleaned = cleanDetails(input)
  if (!cleaned.ok) return { ok: false, message: `Not updated: ${cleaned.message}` }
  const { username, phone, fullName } = cleaned.details
  const db = getDb()
  const [usernameClash] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(ne(users.id, userId), eq(users.username, username)))
    .limit(1)
  if (usernameClash) return { ok: false, message: 'Not updated: username_taken' }
  const [phoneClash] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(ne(users.id, userId), eq(users.phone, phone)))
    .limit(1)
  if (phoneClash) return { ok: false, message: 'Not updated: phone_taken' }

  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)
  // The new password and the sign-out everywhere together: a failure leaves neither, so the
  // command can simply be run again. The account is locked first: one removed meanwhile is
  // reported, not given a password that was never saved.
  try {
    const updated = await db.transaction(async (tx) => {
      const [account] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, userId),
            inArray(users.kind, ['govt', 'ops']),
            roleId === undefined ? undefined : eq(users.roleId, roleId)
          )
        )
        .for('update')
      if (!account) return false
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
        .where(eq(users.id, account.id))
      await tx.delete(sessions).where(eq(sessions.userId, account.id))
      return true
    })
    if (!updated) {
      return {
        ok: false,
        message: 'Not updated: the account is gone or changed role; run it again'
      }
    }
  } catch (error) {
    // Taken by another account since the checks above
    if (isPhoneConflict(error)) return { ok: false, message: 'Not updated: phone_taken' }
    if (isUniqueViolation(error, 'users_username_unique'))
      return { ok: false, message: 'Not updated: username_taken' }
    throw error
  }
  return { ok: true, action: 'updated', username, password }
}

// The holder of a role only one account may have, if anyone holds it
export async function holderOf(role: SingleHolderRole): Promise<ManagedAccount | null> {
  return (await listManagedAccounts()).find((a) => a.roleKey === role) ?? null
}

// The safety net when the government admin (or a platform operator) is locked out: a new
// temporary password, replaced at their next login, every session ended, and their failed logins
// forgotten (so the rate limit doesn't refuse the new password for 15 minutes). Works in
// production: nobody else can reset these accounts. It resets only the account the operator
// confirmed (`userId`), and only while it still holds the role and is enabled: one disabled or
// replaced meanwhile is refused, and no password is printed that was never saved.
export async function resetPassword(
  role: SingleHolderRole,
  userId: number
): Promise<{ ok: true; username: string; password: string } | { ok: false; message: string }> {
  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)
  const [roleRow] = await getDb()
    .select({ id: roles.id })
    .from(roles)
    .where(and(isNull(roles.companyId), eq(roles.key, role)))
  if (!roleRow) return { ok: false, message: `The ${role} role is missing: run db:migrate` }
  return getDb().transaction(async (tx) => {
    const [holder] = await tx
      .select({ id: users.id, username: users.username, disabledAt: users.disabledAt })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.roleId, roleRow.id)))
      .for('update')
    if (!holder) {
      return { ok: false as const, message: `That account no longer holds the ${role} role` }
    }
    if (holder.disabledAt !== null) {
      return { ok: false as const, message: `${holder.username} is disabled` }
    }
    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: true })
      .where(eq(users.id, holder.id))
    await tx.delete(sessions).where(eq(sessions.userId, holder.id))
    // Failures from any address count against the username: they'd refuse the new password too
    await tx
      .delete(loginAttempts)
      .where(and(eq(loginAttempts.username, holder.username), eq(loginAttempts.succeeded, false)))
    return { ok: true as const, username: holder.username, password }
  })
}

// Replacing the holder of a one-person role (the government admin, the platform admin, the
// developer), in production too: the holder confirmed by the operator (`holderId`) is moved off
// the role (to a government agent's role, which gives an ops account no permissions) and disabled,
// keeping their history (charge changes, decisions, the fee's log point to them), and every
// session of theirs ends; the new holder is created with a temporary password. All in one
// transaction: nothing changes unless the new account is made. The new username and phone must be
// free (the old holder keeps theirs).
export async function replaceHolder(
  role: SingleHolderRole,
  holderId: number,
  input: AccountDetails
): Promise<
  | { ok: true; replaced: string; username: string; password: string }
  | { ok: false; message: string }
> {
  const cleaned = cleanDetails(input)
  if (!cleaned.ok) return { ok: false, message: `Not replaced: ${cleaned.message}` }
  const { username, phone, fullName } = cleaned.details
  const db = getDb()
  const [usernameClash] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1)
  if (usernameClash) return { ok: false, message: 'Not replaced: username_taken' }
  const [phoneClash] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1)
  if (phoneClash) return { ok: false, message: 'Not replaced: phone_taken' }
  const roleRows = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(and(isNull(roles.companyId), inArray(roles.key, [role, 'govt_agent'])))
  const roleId = roleRows.find((r) => r.key === role)?.id
  const parkingRoleId = roleRows.find((r) => r.key === 'govt_agent')?.id
  if (!roleId || !parkingRoleId) return { ok: false, message: 'A role is missing: run db:migrate' }

  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)
  try {
    return await db.transaction(async (tx) => {
      const [holder] = await tx
        .select({ id: users.id, username: users.username, kind: users.kind })
        .from(users)
        .where(and(eq(users.id, holderId), eq(users.roleId, roleId)))
        .for('update')
      if (!holder) {
        return { ok: false as const, message: `That account no longer holds the ${role} role` }
      }
      await tx
        .update(users)
        .set({ roleId: parkingRoleId, disabledAt: new Date() })
        .where(eq(users.id, holder.id))
      await tx.delete(sessions).where(eq(sessions.userId, holder.id))
      await tx.insert(users).values({
        kind: holder.kind,
        roleId,
        username,
        fullName,
        phone,
        passwordHash,
        mustChangePassword: true
      })
      return { ok: true as const, replaced: holder.username, username, password }
    })
  } catch (error) {
    if (isPhoneConflict(error)) return { ok: false, message: 'Not replaced: phone_taken' }
    if (isUniqueViolation(error, 'users_username_unique'))
      return { ok: false, message: 'Not replaced: username_taken' }
    throw error
  }
}

// The accounts to remove changed after the operator confirmed the list
export class RestoreChanged extends Error {
  constructor(readonly toRemove: string[]) {
    super(`The accounts to remove are now: ${toRemove.join(', ') || 'none'}. Run it again.`)
  }
}

export interface RestoreSummary {
  // Trial accounts put back as they're listed on the login page
  restored: string[]
  // Trial accounts that didn't exist and were made
  created: string[]
  // Other government and platform accounts, removed
  removed: string[]
}

// Where a removed account's history goes: the trial account of the same rank on its side (the
// government admin's to ministry.demo, the other government roles' to the supervisor, …)
const HISTORY_HEIR: Record<string, string> = {
  govt_admin: 'ministry.demo',
  govt_supervisor: 'ministry.supervisor',
  govt_agent: 'ministry.supervisor',
  govt_officer: 'ministry.supervisor',
  ops_admin: 'amd.admin',
  ops_dev: 'amd.dev'
}

// Development only: the government's and the platform's accounts become exactly the trial ones,
// with their trial roles, names, phones and passwords, enabled. Every other government or platform
// account is removed; what it did (reports, decisions, tax and fee changes) is kept under the
// trial account of the same rank, so no history is lost and nothing points at a missing account.
// All of it in one transaction, with the users table locked against new accounts meanwhile.
//
// `confirmed`: the accounts the operator agreed to remove, by id and username (what
// listManagedAccounts showed them). If the accounts to remove differ by the time it runs (one made
// or renamed in between), it changes nothing and says so; null skips that check (--yes).
export async function restoreTrialAccounts(
  confirmed: readonly { id: number; username: string }[] | null = null
): Promise<RestoreSummary> {
  const db = getDb()
  const roleRows = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(isNull(roles.companyId))
  const roleId = (key: string): number => {
    const role = roleRows.find((r) => r.key === key)
    if (!role) throw new Error(`The ${key} role is missing: run db:migrate`)
    return role.id
  }
  // Hashing takes a while: before the transaction
  const hashes = new Map<string, string>()
  for (const account of TRIAL_ACCOUNTS) {
    hashes.set(account.username, await hashPassword(account.password))
  }

  return db.transaction(async (tx) => {
    // No account can be made, changed or row-locked (sign-up, Team, Users, a password reset) until
    // this commits, so none slips past it; EXCLUSIVE also waits for a reset holding a row lock,
    // instead of deadlocking with it. Plain reads go on.
    await tx.execute(sql`LOCK TABLE ${users} IN EXCLUSIVE MODE`)
    // Usernames and phones are unique across all accounts: a company member with a trial username
    // or phone would stop it halfway (and roll it back), so it's reported, under the lock, before
    // anything is written
    const [clash] = await tx
      .select({ username: users.username, phone: users.phone })
      .from(users)
      .where(
        and(
          eq(users.kind, 'company'),
          or(
            inArray(
              users.phone,
              TRIAL_ACCOUNTS.map((a) => a.phone)
            ),
            inArray(users.username, TRIAL_USERNAMES)
          )
        )
      )
      .limit(1)
    if (clash) {
      throw new Error(
        `${clash.username} (${clash.phone}), a company account, uses a trial username or phone`
      )
    }
    const summary: RestoreSummary = { restored: [], created: [], removed: [] }
    const all = await tx
      .select({ id: users.id, username: users.username, roleId: users.roleId })
      .from(users)
      .where(inArray(users.kind, ['govt', 'ops']))
      .for('update')
    // Out of every single-holder role and off every trial phone first, so the trial accounts can
    // take theirs back whatever order they come in (the removed ones go at the end)
    if (all.length > 0) {
      await tx
        .update(users)
        .set({ roleId: roleId('govt_agent'), phone: sql`'restoring-' || ${users.id}` })
        .where(
          inArray(
            users.id,
            all.map((u) => u.id)
          )
        )
    }

    const ids = new Map<string, number>()
    for (const account of TRIAL_ACCOUNTS) {
      const values = {
        kind: account.kind,
        roleId: roleId(account.role),
        fullName: account.fullName,
        phone: account.phone,
        passwordHash: hashes.get(account.username)!,
        isDemo: true,
        mustChangePassword: false,
        disabledAt: null
      }
      const existing = all.find((u) => u.username === account.username)
      if (existing) {
        await tx.update(users).set(values).where(eq(users.id, existing.id))
        ids.set(account.username, existing.id)
        summary.restored.push(account.username)
      } else {
        const [created] = await tx
          .insert(users)
          .values({ ...values, username: account.username })
          .returning({ id: users.id })
        ids.set(account.username, created.id)
        summary.created.push(account.username)
      }
    }

    const others = all.filter((u) => !TRIAL_USERNAMES.includes(u.username))
    if (confirmed !== null) {
      const key = (u: { id: number; username: string }): string => `${u.id}:${u.username}`
      const now = others.map(key).sort()
      const agreed = confirmed.map(key).sort()
      if (now.length !== agreed.length || now.some((u, i) => u !== agreed[i])) {
        throw new RestoreChanged(others.map((u) => u.username))
      }
    }
    for (const other of others) {
      const key = roleRows.find((r) => r.id === other.roleId)?.key ?? 'govt_agent'
      const heir = ids.get(HISTORY_HEIR[key] ?? 'ministry.supervisor')!
      await tx
        .update(tripReports)
        .set({ reportedBy: heir })
        .where(eq(tripReports.reportedBy, other.id))
      await tx
        .update(tripReports)
        .set({ resolvedBy: heir })
        .where(eq(tripReports.resolvedBy, other.id))
      await tx
        .update(tripDecisions)
        .set({ decidedBy: heir })
        .where(eq(tripDecisions.decidedBy, other.id))
      await tx
        .update(chargeChanges)
        .set({ changedBy: heir })
        .where(eq(chargeChanges.changedBy, other.id))
      await tx
        .update(pricingChanges)
        .set({ changedBy: heir })
        .where(eq(pricingChanges.changedBy, other.id))
      await tx
        .update(companyReviews)
        .set({ decidedBy: heir })
        .where(eq(companyReviews.decidedBy, other.id))
      await tx
        .update(supportTickets)
        .set({ resolvedBy: heir })
        .where(eq(supportTickets.resolvedBy, other.id))
      summary.removed.push(other.username)
    }
    if (others.length > 0) {
      // Their sessions go with them (ON DELETE CASCADE)
      await tx.delete(users).where(
        inArray(
          users.id,
          others.map((u) => u.id)
        )
      )
    }
    // The trial accounts' passwords are back to the listed ones: whoever was signed in as them
    // signs in again
    await tx.delete(sessions).where(inArray(sessions.userId, [...ids.values()]))
    return summary
  })
}
