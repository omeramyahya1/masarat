// The government's and the platform's accounts as the server's shell manages them (user:create,
// user:reset-password, accounts:restore-trial). Company accounts are their admins' business, in
// the Company portal.
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { USERNAME_PATTERN } from '@masarat/shared/auth'
import { DEMO_GOVT_ACCOUNTS, DEMO_OPS_ACCOUNTS } from '@masarat/shared/demo'
import type { BuiltinRoleKey } from '@masarat/shared/permissions'
import {
  chargeChanges,
  getDb,
  isUniqueViolation,
  roles,
  sessions,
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
// password, is enabled again and signed out everywhere. Its role and history stay.
export async function updateAccount(userId: number, input: AccountDetails): Promise<Outcome> {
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
        .where(and(eq(users.id, userId), inArray(users.kind, ['govt', 'ops'])))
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
    if (!updated) return { ok: false, message: 'Not updated: the account is gone' }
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
// temporary password, replaced at their next login, and every session ended. Works in production:
// nobody else can reset these accounts. A disabled account stays disabled, so it's refused.
export async function resetPassword(
  role: SingleHolderRole
): Promise<{ ok: true; username: string; password: string } | { ok: false; message: string }> {
  const holder = await holderOf(role)
  if (!holder) return { ok: false, message: `Nobody holds the ${role} role` }
  if (holder.disabled) return { ok: false, message: `${holder.username} is disabled` }
  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)
  await getDb().transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: true })
      .where(eq(users.id, holder.id))
    await tx.delete(sessions).where(eq(sessions.userId, holder.id))
  })
  return { ok: true, username: holder.username, password }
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
  ops_admin: 'masarat.admin',
  ops_dev: 'masarat.dev'
}

// Development only: the government's and the platform's accounts become exactly the trial ones,
// with their trial roles, names, phones and passwords, enabled. Every other government or platform
// account is removed; what it did (reports, decisions, tax and fee changes) is kept under the
// trial account of the same rank, so no history is lost and nothing points at a missing account.
// All of it in one transaction.
export async function restoreTrialAccounts(): Promise<RestoreSummary> {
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
  // Phones are unique across all accounts: a company member with a trial phone would stop it
  const [clash] = await db
    .select({ username: users.username, phone: users.phone })
    .from(users)
    .where(
      and(
        eq(users.kind, 'company'),
        inArray(
          users.phone,
          TRIAL_ACCOUNTS.map((a) => a.phone)
        )
      )
    )
    .limit(1)
  if (clash) {
    throw new Error(`${clash.username}, a company account, uses the trial phone ${clash.phone}`)
  }
  // Hashing takes a while: before the transaction
  const hashes = new Map<string, string>()
  for (const account of TRIAL_ACCOUNTS) {
    hashes.set(account.username, await hashPassword(account.password))
  }

  return db.transaction(async (tx) => {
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
