// The government's and the platform's accounts from the server's shell (src/scripts/accounts.ts):
// restoring the trial accounts, updating one, resetting the admin's password, and development
// refusing to create an account the command can only update there
import { beforeAll, describe, expect, test } from 'bun:test'
import { and, eq, isNull } from 'drizzle-orm'
import { DEMO_GOVT_ACCOUNTS, DEMO_OPS_ACCOUNTS } from '@amd/shared/demo'
import { chargeChanges, charges, getDb, roles, sessions, users } from '../src/db'
import {
  RestoreChanged,
  holderOf,
  listManagedAccounts,
  replaceHolder,
  resetPassword,
  restoreTrialAccounts,
  updateAccount
} from '../src/scripts/accounts'
import { createOrUpdateAdmin } from '../src/scripts/createAdmin'
import { createSessionIfCurrent } from '../src/services/sessions'
import { browser, resetData } from './helpers'

const roleId = async (key: string): Promise<number> => {
  const [role] = await getDb()
    .select({ id: roles.id })
    .from(roles)
    .where(and(isNull(roles.companyId), eq(roles.key, key)))
  return role.id
}
const userNamed = async (username: string): Promise<typeof users.$inferSelect | undefined> =>
  (await getDb().select().from(users).where(eq(users.username, username)))[0]
const logsIn = async (username: string, password: string): Promise<boolean> =>
  (await browser().call('POST', '/auth/login', { username, password })).status === 200

beforeAll(async () => {
  await resetData()
}, 60_000)

describe('accounts:restore-trial', () => {
  test('the trial accounts come back as listed; the others go, their history kept', async () => {
    // Development can only update: with no government admin yet, user:create refuses
    const refused = await createOrUpdateAdmin('real.admin', '0915550001', 'Real Admin', false)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.message).toContain('No government admin to update')

    // A deployment's own admin, who changed a tax
    expect((await createOrUpdateAdmin('real.admin', '0915550001', 'Real Admin', true)).ok).toBe(
      true
    )
    const real = (await userNamed('real.admin'))!
    const [vat] = await getDb().select({ id: charges.id }).from(charges).limit(1)
    await getDb().insert(chargeChanges).values({
      chargeId: vat.id,
      field: 'active',
      oldValue: 'true',
      newValue: 'false',
      changedBy: real.id
    })

    const first = await restoreTrialAccounts()
    expect(first.removed).toEqual(['real.admin'])
    expect(first.created.sort()).toEqual(
      [...DEMO_GOVT_ACCOUNTS, ...DEMO_OPS_ACCOUNTS].map((a) => a.username).sort()
    )
    expect(await userNamed('real.admin')).toBeUndefined()
    const demo = (await userNamed('ministry.demo'))!
    expect(demo.roleId).toBe(await roleId('govt_admin'))
    // The change is now the trial admin's
    const [change] = await getDb().select().from(chargeChanges)
    expect(change.changedBy).toBe(demo.id)

    // Someone messes them up: the admin demoted, the agent's password changed and disabled
    await getDb()
      .update(users)
      .set({ roleId: await roleId('govt_agent') })
      .where(eq(users.id, demo.id))
    await getDb()
      .update(users)
      .set({ passwordHash: 'x', disabledAt: new Date(), fullName: 'Someone' })
      .where(eq(users.username, 'ministry.agent'))
    // An account made after the operator confirmed the list stops the restore, changing nothing
    await getDb()
      .insert(users)
      .values({
        kind: 'govt',
        roleId: await roleId('govt_agent'),
        username: 'late.agent',
        fullName: 'Late',
        phone: '+249915550077',
        passwordHash: 'x'
      })
    await expect(restoreTrialAccounts([])).rejects.toBeInstanceOf(RestoreChanged)
    expect(await userNamed('late.agent')).toBeDefined()
    const late = (await userNamed('late.agent'))!
    // Renamed onto an approved username, a different account still doesn't match what was approved
    await expect(
      restoreTrialAccounts([{ id: late.id + 1, username: 'late.agent' }])
    ).rejects.toBeInstanceOf(RestoreChanged)
    const second = await restoreTrialAccounts([{ id: late.id, username: 'late.agent' }])
    expect(second.created).toEqual([])
    expect(second.removed).toEqual(['late.agent'])
    expect((await userNamed('ministry.demo'))!.roleId).toBe(await roleId('govt_admin'))
    expect(await userNamed('ministry.agent')).toMatchObject({
      disabledAt: null,
      fullName: 'Revenue Analyst',
      isDemo: true,
      mustChangePassword: false
    })
    for (const account of [...DEMO_GOVT_ACCOUNTS, ...DEMO_OPS_ACCOUNTS]) {
      expect(await logsIn(account.username, account.password)).toBe(true)
    }
    const listed = await listManagedAccounts()
    expect(listed.map((a) => a.username)).toEqual(
      [...DEMO_GOVT_ACCOUNTS, ...DEMO_OPS_ACCOUNTS].map((a) => a.username)
    )
    expect(listed.every((a) => a.trial)).toBe(true)
  })
})

describe('user:create in development', () => {
  // Its own fixture: the trial accounts as listed
  beforeAll(async () => {
    await restoreTrialAccounts()
  })

  test('updates the picked account, with a new temporary password', async () => {
    const agent = (await userNamed('ministry.agent'))!
    const updated = await updateAccount(agent.id, {
      username: 'Field.Agent',
      phone: '0915550009',
      fullName: 'Field Agent'
    })
    expect(updated).toMatchObject({ ok: true, action: 'updated', username: 'field.agent' })
    expect(await userNamed('field.agent')).toMatchObject({
      id: agent.id,
      phone: '+249915550009',
      mustChangePassword: true,
      roleId: await roleId('govt_agent')
    })
    if (updated.ok) expect(await logsIn('field.agent', updated.password)).toBe(true)
    // Another account's username or phone is refused
    const clash = await updateAccount(agent.id, {
      username: 'ministry.supervisor',
      phone: '0915550009',
      fullName: 'x'
    })
    expect(clash).toMatchObject({ ok: false, message: 'Not updated: username_taken' })
  })
})

describe('user:reset-password', () => {
  beforeAll(async () => {
    await restoreTrialAccounts()
  })

  test('a new temporary password for the admin, signed out everywhere', async () => {
    const demo = (await userNamed('ministry.demo'))!
    expect(await logsIn('ministry.demo', 'govt2026')).toBe(true)
    // Locked out by the rate limit: the reset lets the new password in at once
    for (let i = 0; i < 5; i++) await logsIn('ministry.demo', 'wrong-password')
    expect(await logsIn('ministry.demo', 'govt2026')).toBe(false)
    // Only the account confirmed: another id isn't the role's holder
    const agent = (await userNamed('ministry.supervisor'))!
    expect((await resetPassword('govt_admin', agent.id)).ok).toBe(false)
    const result = await resetPassword('govt_admin', demo.id)
    expect(result).toMatchObject({ ok: true, username: 'ministry.demo' })
    expect(await getDb().$count(sessions, eq(sessions.userId, demo.id))).toBe(0)
    expect(await logsIn('ministry.demo', 'govt2026')).toBe(false)
    if (result.ok) expect(await logsIn('ministry.demo', result.password)).toBe(true)
    // A login that verified the old password just before the reset gets no session
    const client = { ip: '127.0.0.1', userAgent: null }
    expect(await createSessionIfCurrent(demo.id, demo.passwordHash, client)).toBeNull()
    expect((await userNamed('ministry.demo'))!.mustChangePassword).toBe(true)

    // A disabled holder stays disabled
    await getDb().update(users).set({ disabledAt: new Date() }).where(eq(users.id, demo.id))
    expect((await resetPassword('govt_admin', demo.id)).ok).toBe(false)
  })
})

describe('user:replace', () => {
  test('the holder is disabled and moved off the role; the new one gets a temporary password', async () => {
    const holder = (await holderOf('ops_dev'))!
    // The trial developer (restored above), who can sign in until replaced
    expect(holder.username).toBe('amd.dev')
    expect(await logsIn('amd.dev', 'amd2026')).toBe(true)
    // The new username and phone must be free (the old holder keeps theirs)
    expect(
      await replaceHolder('ops_dev', holder.id, {
        username: holder.username,
        phone: '0915550101',
        fullName: 'New Dev'
      })
    ).toMatchObject({ ok: false, message: 'Not replaced: username_taken' })
    expect(
      await replaceHolder('ops_dev', holder.id, {
        username: 'new.dev',
        phone: holder.phone,
        fullName: 'New Dev'
      })
    ).toMatchObject({ ok: false, message: 'Not replaced: phone_taken' })

    const replaced = await replaceHolder('ops_dev', holder.id, {
      username: 'new.dev',
      phone: '0915550101',
      fullName: 'New Dev'
    })
    expect(replaced).toMatchObject({ ok: true, replaced: holder.username, username: 'new.dev' })
    if (!replaced.ok) return
    const old = (await userNamed(holder.username))!
    expect(old.disabledAt).not.toBeNull()
    expect(old.roleId).toBe(await roleId('govt_agent'))
    expect(await getDb().$count(sessions, eq(sessions.userId, old.id))).toBe(0)
    const fresh = (await userNamed('new.dev'))!
    expect(fresh).toMatchObject({ kind: 'ops', mustChangePassword: true })
    expect(fresh.roleId).toBe(await roleId('ops_dev'))
    expect(await logsIn('new.dev', replaced.password)).toBe(true)
    // The old holder is disabled: even their right password is refused
    expect(await logsIn(holder.username, 'amd2026')).toBe(false)

    // The confirmed holder no longer holds it: a second replacement of them is refused
    expect(
      await replaceHolder('ops_dev', holder.id, {
        username: 'third.dev',
        phone: '0915550102',
        fullName: 'Third Dev'
      })
    ).toMatchObject({ ok: false, message: 'That account no longer holds the ops_dev role' })
  })

  test('the government admin too', async () => {
    const holder = (await holderOf('govt_admin'))!
    const replaced = await replaceHolder('govt_admin', holder.id, {
      username: 'next.admin',
      phone: '0915550103',
      fullName: 'Next Admin'
    })
    expect(replaced.ok).toBe(true)
    expect((await holderOf('govt_admin'))?.username).toBe('next.admin')
  })
})
