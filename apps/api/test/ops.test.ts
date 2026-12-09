// The platform's operators (ops.amd.gov.sd): their two accounts (made from the shell, one of
// each), what each may reach, and the manifest fee, which only the platform admin sets while the
// government sees it read-only.
import { beforeAll, describe, expect, test } from 'bun:test'
import { and, eq, isNull } from 'drizzle-orm'
import { charges, getDb, roles, users } from '../src/db'
import { createOrUpdateOpsUser } from '../src/scripts/createOpsUser'
import { resetData, signedIn, type Browser } from './helpers'

const DAY_MS = 86_400_000
// "YYYY-MM-DDTHH:MM", local time, `days` from now
const local = (days: number): string => {
  const d = new Date(Date.now() + days * DAY_MS)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T08:00`
}

let opsAdmin: Browser
let opsDev: Browser
let govtAdmin: Browser
let owner: Browser
let vehicleId = 0

const roleId = async (key: string): Promise<number> => {
  const [row] = await getDb()
    .select({ id: roles.id })
    .from(roles)
    .where(and(isNull(roles.companyId), eq(roles.key, key as never)))
  return row.id
}

type Lines = { code: string; amount: number }[]

// A trip's bill lines, as its page shows them
const linesOf = async (id: number): Promise<Lines> =>
  (await owner.call('GET', `/trips/${id}`)).body.data.trip.taxes

// A trip's cost before taxes and fees
const costOf = async (id: number): Promise<number> =>
  (await owner.call('GET', `/trips/${id}`)).body.data.trip.tripCost

// A cargo trip of the owner's, booked and billed: its id
async function billedTrip(): Promise<number> {
  const reference = await owner.call('GET', '/trips/reference')
  const city = Object.fromEntries(
    reference.body.data.cities.map((c: { name: string; id: number }) => [c.name, c.id])
  )
  const branches = await owner.call('GET', '/branches')
  const drivers = await owner.call('GET', '/drivers')
  const created = await owner.call('POST', '/trips', {
    branchId: branches.body.data[0].id,
    vehicleId,
    originCityId: city.Khartoum,
    destinationCityId: city['Port Sudan'],
    items: [
      {
        name: 'Cement',
        quantity: 20,
        unit: 'ton',
        cargoType: 'general_cargo',
        packingType: 'Bags',
        packageCount: 400,
        notes: null
      }
    ],
    departureAt: local(0),
    arrivalAt: local(1),
    tripKind: 'domestic',
    trailers: [],
    driverId: drivers.body.data[0].id,
    shipper: { name: 'Sender Co', address: 'Khartoum', phone: '0911111111' },
    receiver: { name: 'Receiver Co', address: 'Port Sudan', phone: '0922222222' }
  })
  expect(created.status).toBe(200)
  const id = created.body.data.id
  expect((await owner.call('POST', `/trips/${id}/bill`)).status).toBe(200)
  return id
}

// The fee as a test starts from (written directly, unlogged): a fixed amount unless told
const setFee = async (
  cargo: number | null,
  passenger: number | null,
  active = true,
  kind: 'fixed' | 'percent' = 'fixed'
): Promise<void> => {
  await getDb()
    .update(charges)
    .set({ kind, cargoValue: cargo, passengerValue: passenger, active })
    .where(eq(charges.code, 'manifest_fee'))
}

const feeLine = (lines: Lines): number | undefined =>
  lines.find((line) => line.code === 'manifest_fee')?.amount

beforeAll(async () => {
  await resetData()
  opsAdmin = (await signedIn('ops.admin', 'ops_admin', { fullName: 'Platform Admin' })).b
  opsDev = (await signedIn('ops.dev', 'ops_dev')).b
  govtAdmin = (await signedIn('ops.govt', 'govt_admin', { fullName: 'Govt Admin' })).b
  owner = (
    await signedIn('ops.owner', 'company_admin', {
      companyName: 'Ops Test Co',
      address: 'Khartoum',
      tin: '300555'
    })
  ).b
  vehicleId = (
    await owner.call('POST', '/vehicles', {
      plateNumber: 'KH 6/6666',
      registrationNo: 'R-6',
      vehicleType: 'heavy_duty_truck',
      capacity: 30,
      capacityUnit: 'ton'
    })
  ).body.data.id
  await owner.call('POST', '/drivers', { name: 'Ahmed Ali', phone: '0912345678' })
}, 60_000)

describe('the two ops accounts', () => {
  test('each has its own permissions, and nothing of the other sides', async () => {
    const me = async (b: Browser): Promise<Record<string, unknown>> =>
      (await b.call('GET', '/auth/me')).body.user
    expect(await me(opsAdmin)).toMatchObject({
      kind: 'ops',
      company: null,
      branch: null,
      role: { key: 'ops_admin' },
      permissions: ['ops.business', 'ops.fee', 'ops.statements']
    })
    expect(await me(opsDev)).toMatchObject({
      kind: 'ops',
      role: { key: 'ops_dev' },
      permissions: ['ops.system', 'ops.support']
    })
  })

  test('ops accounts are refused the government and company routes', async () => {
    for (const b of [opsAdmin, opsDev]) {
      for (const [method, path] of [
        ['GET', '/govt/reference'],
        ['GET', '/govt/search?query=nile'],
        ['GET', '/govt/charges'],
        ['GET', '/trips'],
        ['GET', '/vehicles']
      ]) {
        expect((await b.call(method, path)).status).toBe(403)
      }
    }
  })

  test('only the platform admin reaches the manifest fee; the government and companies never do', async () => {
    expect((await opsAdmin.call('GET', '/ops/manifest-fee')).status).toBe(200)
    for (const b of [opsDev, govtAdmin, owner]) {
      expect((await b.call('GET', '/ops/manifest-fee')).status).toBe(403)
      expect(
        (await b.call('PUT', '/ops/manifest-fee', { cargoValue: 1, passengerValue: 1 })).status
      ).toBe(403)
    }
  })

  test("the government can't see or give an ops role", async () => {
    const offered = (await govtAdmin.call('GET', '/govt/users/roles')).body.data
    expect(offered.map((r: { key: string }) => r.key)).not.toContain('ops_admin')
    expect(offered.map((r: { key: string }) => r.key)).not.toContain('ops_dev')
    const created = await govtAdmin.call('POST', '/govt/users', {
      username: 'sneaky.ops',
      fullName: 'Sneaky',
      phone: '0915550001',
      roleId: await roleId('ops_admin')
    })
    expect(created.body.error).toBe('role_not_found')
    // Nor are the ops accounts among the government's users
    const listed = (await govtAdmin.call('GET', '/govt/users')).body.data
    expect(listed.map((u: { username: string }) => u.username)).not.toContain('ops.admin')
  })
})

describe('the manifest fee', () => {
  test('the government sees it read-only: a change is refused', async () => {
    const view = (await govtAdmin.call('GET', '/govt/charges')).body.data
    const fee = view.charges.find((c: { code: string }) => c.code === 'manifest_fee')
    // 2% of the trip cost by default (migration 0023)
    expect(fee).toMatchObject({
      kind: 'percent',
      cargoValue: 200,
      passengerValue: 200,
      active: true
    })
    const refused = await govtAdmin.call('PUT', `/govt/charges/${fee.id}`, {
      name: fee.name,
      nameAr: fee.nameAr,
      kind: 'fixed',
      cargoValue: 9999,
      passengerValue: 9999,
      active: false
    })
    expect(refused).toMatchObject({ status: 409, body: { error: 'charge_locked' } })
    // The other charges stay the government's
    const vat = view.charges.find((c: { code: string }) => c.code === 'vat')
    const changed = await govtAdmin.call('PUT', `/govt/charges/${vat.id}`, {
      ...vat,
      cargoValue: 1800
    })
    expect(changed.status).toBe(200)
    await govtAdmin.call('PUT', `/govt/charges/${vat.id}`, { ...vat, cargoValue: 1700 })
  })

  test('by default it is 2% of the trip cost', async () => {
    const trip = await billedTrip()
    expect(feeLine(await linesOf(trip))).toBe(Math.round((await costOf(trip)) * 0.02))
  })

  test('the platform admin changes it; new bills carry it, issued bills keep theirs', async () => {
    await setFee(1500, 1500)
    const before = await billedTrip()
    expect(feeLine(await linesOf(before))).toBe(1500)

    const changed = await opsAdmin.call('PUT', '/ops/manifest-fee', {
      kind: 'fixed',
      cargoValue: 2000,
      passengerValue: 1500
    })
    expect(changed.status).toBe(200)
    expect(changed.body.data.fee).toMatchObject({ cargoValue: 2000, passengerValue: 1500 })
    // One log row per changed value, under the platform admin
    expect(changed.body.data.history[0]).toMatchObject({
      field: 'cargoValue',
      oldValue: '1500',
      newValue: '2000',
      oldValueKind: 'fixed',
      newValueKind: 'fixed',
      changedBy: 'Platform Admin',
      changedByKind: 'ops'
    })
    expect(changed.body.data.history).toHaveLength(1)

    expect(feeLine(await linesOf(await billedTrip()))).toBe(2000)
    // The bill issued before keeps its line
    expect(feeLine(await linesOf(before))).toBe(1500)

    // The government sees the change, made by "the platform", not by whom
    const govtView = (await govtAdmin.call('GET', '/govt/charges')).body.data
    const entry = govtView.history.find((h: { field: string }) => h.field === 'cargoValue')
    expect(entry).toMatchObject({ newValue: '2000', changedBy: null })
    expect(JSON.stringify(govtView)).not.toContain('Platform Admin')
  })

  test('the same values change nothing; bad values are refused', async () => {
    await setFee(2000, 1500)
    const before = (await opsAdmin.call('GET', '/ops/manifest-fee')).body.data.history.length
    const same = await opsAdmin.call('PUT', '/ops/manifest-fee', {
      kind: 'fixed',
      cargoValue: 2000,
      passengerValue: 1500
    })
    expect(same.body.data.history).toHaveLength(before)
    for (const [input, error] of [
      [{ kind: 'fixed', cargoValue: -1, passengerValue: 1500 }, 'invalid_fee'],
      [{ kind: 'fixed', cargoValue: 1.5, passengerValue: 1500 }, 'invalid_fee'],
      [{ kind: 'fixed', cargoValue: 1_000_001, passengerValue: 1500 }, 'invalid_fee'],
      // A percentage is in basis points, up to 100%
      [{ kind: 'percent', cargoValue: 10_001, passengerValue: 200 }, 'invalid_fee'],
      [{ kind: 'fixed', cargoValue: null, passengerValue: null }, 'invalid_charge'],
      [{ kind: 'fixed', cargoValue: '2000', passengerValue: 1500 }, 'invalid_request'],
      [{ kind: 'flat', cargoValue: 2000, passengerValue: 1500 }, 'invalid_request'],
      [{ cargoValue: 2000, passengerValue: 1500 }, 'invalid_request']
    ] as const) {
      expect((await opsAdmin.call('PUT', '/ops/manifest-fee', input)).body.error).toBe(error)
    }
    // "Not charged" on one kind of trip is allowed
    const passengersOnly = await opsAdmin.call('PUT', '/ops/manifest-fee', {
      kind: 'fixed',
      cargoValue: null,
      passengerValue: 1500
    })
    expect(passengersOnly.body.data.fee).toMatchObject({ cargoValue: null, passengerValue: 1500 })
  })

  test('saving switches it back on if the government had switched it off before', async () => {
    await setFee(null, 1500, false)
    const saved = await opsAdmin.call('PUT', '/ops/manifest-fee', {
      kind: 'fixed',
      cargoValue: null,
      passengerValue: 1500
    })
    expect(saved.body.data.fee.active).toBe(true)
    expect(saved.body.data.history[0]).toMatchObject({
      field: 'active',
      oldValue: 'false',
      newValue: 'true',
      changedByKind: 'ops'
    })
  })

  test('changing the kind logs it with both values, each in its own kind', async () => {
    await setFee(1500, 1500)
    const changed = await opsAdmin.call('PUT', '/ops/manifest-fee', {
      kind: 'percent',
      cargoValue: 250,
      passengerValue: 1500
    })
    expect(changed.status).toBe(200)
    expect(changed.body.data.fee).toMatchObject({
      kind: 'percent',
      cargoValue: 250,
      passengerValue: 1500
    })
    const latest = changed.body.data.history.slice(0, 3)
    expect(latest).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'kind', oldValue: 'fixed', newValue: 'percent' }),
        expect.objectContaining({
          field: 'cargoValue',
          oldValue: '1500',
          newValue: '250',
          oldValueKind: 'fixed',
          newValueKind: 'percent'
        }),
        // Same number, but 1,500 SDG became 15%: logged too
        expect.objectContaining({
          field: 'passengerValue',
          oldValue: '1500',
          newValue: '1500',
          oldValueKind: 'fixed',
          newValueKind: 'percent'
        })
      ])
    )
    // A new bill carries 2.5% of its trip cost
    const trip = await billedTrip()
    expect(feeLine(await linesOf(trip))).toBe(Math.round((await costOf(trip)) * 0.025))
    // The government's history reads each value in its kind
    const govtView = (await govtAdmin.call('GET', '/govt/charges')).body.data
    expect(govtView.history.find((h: { field: string }) => h.field === 'cargoValue')).toMatchObject(
      { oldValueKind: 'fixed', newValueKind: 'percent', changedBy: null }
    )
  })
})

// Last: it replaces the ops accounts the tests above are signed in as
describe('ops:create-user', () => {
  test('one account of each role: production refuses a second, development updates it', async () => {
    // The platform admin exists (above): production won't make another
    const second = await createOrUpdateOpsUser('admin', 'platform.two', '0917770003', 'Two', true)
    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.message).toContain('already exists')

    // Without a developer, production makes one, once
    await getDb()
      .delete(users)
      .where(eq(users.roleId, await roleId('ops_dev')))
    const dev = await createOrUpdateOpsUser('dev', 'Dev.One', '0917770002', 'Dev One', true)
    expect(dev).toMatchObject({ ok: true, action: 'created', username: 'dev.one' })
    expect((await createOrUpdateOpsUser('dev', 'dev.two', '0917770004', 'Two', true)).ok).toBe(
      false
    )

    // Development updates the holder instead, with a new temporary password
    const updated = await createOrUpdateOpsUser('admin', 'platform.two', '0917770003', 'Two', false)
    expect(updated).toMatchObject({ ok: true, action: 'updated', username: 'platform.two' })
    const [row] = await getDb()
      .select()
      .from(users)
      .where(eq(users.roleId, await roleId('ops_admin')))
    expect(row).toMatchObject({ kind: 'ops', companyId: null, mustChangePassword: true })
    const opsUsers = await getDb().select().from(users).where(eq(users.kind, 'ops'))
    expect(opsUsers).toHaveLength(2)

    // Bad input is refused before anything is written
    expect((await createOrUpdateOpsUser('dev', 'x', '0917770005', 'Bad', false)).ok).toBe(false)
    expect((await createOrUpdateOpsUser('dev', 'dev.three', '123', 'Bad', false)).ok).toBe(false)
  })

  test('the database keeps each ops role to one account', async () => {
    const insert = getDb()
      .insert(users)
      .values({
        username: 'ops.third',
        kind: 'ops',
        fullName: 'Third',
        phone: '+249917770009',
        passwordHash: 'x',
        roleId: await roleId('ops_dev')
      })
    let refused = false
    try {
      await insert
    } catch (error) {
      refused = String((error as { cause?: unknown }).cause ?? error).includes(
        'users_one_ops_dev_idx'
      )
    }
    expect(refused).toBe(true)
  })
})
