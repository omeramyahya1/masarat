// The platform operators' figures and tools: the platform admin's overview and trips, the monthly
// revenue statement (built by the export worker), and the developer's status page; and who may see
// which.
import { publishWorkerConfig, whereTo, withoutCredentials } from '../src/services/configSummary'
import { config } from '../src/config'
import { beforeAll, describe, expect, test } from 'bun:test'
import ExcelJS from 'exceljs'
import { eq } from 'drizzle-orm'
import { STATEMENT_LABEL_KEYS } from '@amd/shared/ops'
import { MANIFEST_FEE_CODE } from '@amd/shared/tax'
import { charges, getDb } from '../src/db'
import { resetDashboardFacts } from '../src/services/dashboardFacts'
import { exportConcurrency } from '../src/services/exportQueue'
import { exportThrough, resetData, signedIn, type Browser } from './helpers'

const DAY_MS = 86_400_000
// "YYYY-MM-DDTHH:MM", local time, `days` from now
const local = (days: number): string => {
  const d = new Date(Date.now() + days * DAY_MS)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T08:00`
}
const now = new Date()
const MONTH = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

// The statement's labels: their own key, so the tests can find the cells
const LABELS = Object.fromEntries(STATEMENT_LABEL_KEYS.map((key) => [key, `L-${key}`]))

let opsAdmin: Browser
let opsDev: Browser
let govtAdmin: Browser
let owner: Browser
let cities: Record<string, number> = {}
let khartoumState = 0
let vehicleId = 0

// A cargo trip Khartoum → Port Sudan; paid (authorized) unless `pay` is false
async function trip(pay = true): Promise<number> {
  const branches = await owner.call('GET', '/branches')
  const drivers = await owner.call('GET', '/drivers')
  const created = await owner.call('POST', '/trips', {
    branchId: branches.body.data[0].id,
    vehicleId,
    originCityId: cities.Khartoum,
    destinationCityId: cities['Port Sudan'],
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
  const id = created.body.data.id
  expect((await owner.call('POST', `/trips/${id}/bill`)).status).toBe(200)
  if (pay) {
    await owner.call('POST', `/trips/${id}/simulate-payment`)
    expect((await owner.call('POST', `/trips/${id}/refresh`)).body.data.trip.status).toBe(
      'certified'
    )
  }
  return id
}

beforeAll(async () => {
  await resetData()
  // Earlier files' nightly aggregates would count their trips
  await resetDashboardFacts()
  // A fixed fee, so AMD's cut is a round 1,500 SDG a bill whatever the trips cost
  await getDb()
    .update(charges)
    .set({ kind: 'fixed', cargoValue: 1500, passengerValue: 1500 })
    .where(eq(charges.code, MANIFEST_FEE_CODE))
  opsAdmin = (await signedIn('figures.admin', 'ops_admin')).b
  opsDev = (await signedIn('figures.dev', 'ops_dev', { fullName: 'Dev Person' })).b
  govtAdmin = (await signedIn('figures.govt', 'govt_admin')).b
  owner = (
    await signedIn('figures.owner', 'company_admin', {
      companyName: 'Figures Co',
      address: 'Khartoum',
      tin: '300444'
    })
  ).b
  const reference = (await opsAdmin.call('GET', '/ops/reference')).body.data
  cities = Object.fromEntries(
    reference.cities.map((c: { name: string; id: number }) => [c.name, c.id])
  )
  khartoumState = reference.cities.find((c: { name: string }) => c.name === 'Khartoum').stateId
  vehicleId = (
    await owner.call('POST', '/vehicles', {
      plateNumber: 'KH 5/5555',
      registrationNo: 'R-5',
      vehicleType: 'heavy_duty_truck',
      capacity: 30,
      capacityUnit: 'ton'
    })
  ).body.data.id
  await owner.call('POST', '/drivers', { name: 'Ahmed Ali', phone: '0912345678' })
  await trip()
  await trip()
  // Billed, not paid yet
  await trip(false)
}, 60_000)

describe('who may see what', () => {
  test("the developer sees only the system; the platform admin everything but the system's", async () => {
    for (const path of ['/ops/overview', '/ops/trips', '/ops/reference', '/ops/statements/current'])
      expect((await opsDev.call('GET', path)).status).toBe(403)
    expect((await opsAdmin.call('GET', '/ops/system')).status).toBe(403)
    for (const b of [govtAdmin, owner]) {
      for (const path of ['/ops/overview', '/ops/system'])
        expect((await b.call('GET', path)).status).toBe(403)
    }
  })
})

describe('the overview', () => {
  test("what was paid, AMD's cut, the government's fees, the bills and growth", async () => {
    const { body } = await opsAdmin.call('GET', '/ops/overview?period=today')
    const data = body.data
    expect(data.range).toMatchObject({ period: 'today' })
    expect(data.range.from).toBe(data.range.to)
    expect(data.platformFee).toEqual({ amount: 3000, bills: 2 })
    expect(data.revenue.bills).toBe(2)
    // The paid revenue is AMD's cut plus the government's fees
    const govt = data.govtFees.reduce((sum: number, f: { amount: number }) => sum + f.amount, 0)
    expect(govt + data.platformFee.amount).toBe(data.revenue.amount)
    expect(data.govtFees.map((f: { code: string }) => f.code)).toEqual(
      expect.arrayContaining(['vat', 'business_profit', 'locality'])
    )
    expect(data.govtFees.map((f: { code: string }) => f.code)).not.toContain('manifest_fee')
    expect(data.govtFees[0].code).toBe('vat')
    // Three bills issued today, two paid
    expect(data.bills).toMatchObject({ issued: 3, paid: 2 })
    expect(data.growth).toEqual({ companies: 1, vehicles: 1 })
    expect(data.monthly).toEqual([{ month: MONTH, amount: 3000, bills: 2 }])
    expect(data.stale).toBe(false)
  })

  test('this month and the year to date include today; a bad period falls back to the month', async () => {
    for (const period of ['month', 'ytd']) {
      const data = (await opsAdmin.call('GET', `/ops/overview?period=${period}`)).body.data
      expect(data.platformFee.amount).toBe(3000)
      expect(data.bills.issued).toBe(3)
    }
    const fallback = (await opsAdmin.call('GET', '/ops/overview?period=decade')).body.data
    expect(fallback.range.period).toBe('month')
  })
})

describe('trips from and to', () => {
  test('every booked trip by route and status, by city or by state', async () => {
    const byCity = (await opsAdmin.call('GET', '/ops/trips?period=today&level=city')).body.data
    expect(byCity.total).toBe(3)
    expect(byCity.rows).toEqual([
      {
        originId: cities.Khartoum,
        destinationId: cities['Port Sudan'],
        total: 3,
        byStatus: { certified: 2, billed: 1 }
      }
    ])
    expect(byCity.places).toEqual(
      expect.arrayContaining([
        { id: cities.Khartoum, outgoing: 3, incoming: 0 },
        { id: cities['Port Sudan'], outgoing: 0, incoming: 3 }
      ])
    )
    const byState = (await opsAdmin.call('GET', '/ops/trips?period=month&level=state')).body.data
    expect(byState.level).toBe('state')
    expect(byState.rows[0]).toMatchObject({ originId: khartoumState, total: 3 })
  })
})

describe('the revenue statement', () => {
  test("a month's fees as a workbook: summary, days and, when asked, every bill", async () => {
    const file = await exportThrough(
      opsAdmin,
      { month: MONTH, includeBills: true, labels: LABELS },
      '/ops/statements'
    )
    expect(file.status).toBe(200)
    expect(file.headers.get('content-disposition')).toContain(`amd-statement-${MONTH}.xlsx`)
    expect(JSON.parse(file.headers.get('x-export-rows') ?? '{}')).toEqual({ days: 1, bills: 2 })

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(file.body)
    expect(workbook.worksheets.map((s) => s.name)).toEqual([
      'L-sheetSummary',
      'L-sheetDays',
      'L-sheetBills'
    ])
    const summary = workbook.worksheets[0]
    const rowOf = (label: string): ExcelJS.CellValue[] => {
      let found: ExcelJS.CellValue[] = []
      summary.eachRow((row) => {
        if (row.getCell(1).value === label) found = [row.getCell(2).value, row.getCell(3).value]
      })
      return found
    }
    expect(rowOf('L-totalDue')).toEqual([2, 3000])
    expect(rowOf('L-cargo')).toEqual([2, 3000])
    expect(rowOf('L-passenger')).toEqual([0, 0])
    const bills = workbook.worksheets[2]
    // A header and the two paid bills, each with its fee and receipt number
    expect(bills.rowCount).toBe(3)
    expect(bills.getRow(2).getCell(7).value).toBe(1500)
    expect(String(bills.getRow(2).getCell(3).value)).toMatch(/^MSR-/)
  })

  test("without the bills' sheet; a month not started yet is refused; only its owner sees it", async () => {
    const file = await exportThrough(
      opsAdmin,
      { month: MONTH, includeBills: false, labels: LABELS },
      '/ops/statements'
    )
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(file.body)
    expect(workbook.worksheets).toHaveLength(2)

    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    const future = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
    const refused = await opsAdmin.call('POST', '/ops/statements', {
      month: future,
      includeBills: false,
      labels: LABELS
    })
    expect(refused.body.error).toBe('invalid_month')

    // One queued here: the account's latest is this one
    const queued = await opsAdmin.call('POST', '/ops/statements', {
      month: MONTH,
      includeBills: false,
      labels: LABELS
    })
    expect(queued.status).toBe(202)
    const { drainExports } = await import('../src/services/exportWorker')
    await drainExports()
    const latest = (await opsAdmin.call('GET', '/ops/statements/current')).body.data
    expect(latest).toMatchObject({ id: queued.body.data.id, status: 'done' })
    // The government admin can't reach it, even by its id
    expect((await govtAdmin.call('GET', `/govt/exports/${queued.body.data.id}`)).status).toBe(404)
  })

  test('the platform admin counts towards the exports prepared at once', async () => {
    expect(await exportConcurrency(null)).toBe(2)
  })
})

describe('the system', () => {
  test('sessions by kind, the ops accounts online, health, the queue and the jobs', async () => {
    const data = (await opsDev.call('GET', '/ops/system')).body.data
    expect(data.sessions).toMatchObject({ company: 1, govt: 1, ops: 2 })
    expect(data.opsOnline).toEqual(
      expect.arrayContaining([{ username: 'figures.dev', fullName: 'Dev Person', role: 'ops_dev' }])
    )
    expect(data.health.postgres).toBe('ok')
    expect(data.database.sizeBytes).toBeGreaterThan(0)
    expect(data.database.replica).toEqual({ configured: false, lagSeconds: null })
    expect(data.exportQueue).toEqual({ queued: 0, running: 0 })
    expect(data.jobs.map((j: { name: string }) => j.name)).toEqual([
      'sessions.purge',
      'uploads.sweep',
      'trips.archive',
      'dashboard.aggregate',
      'bills.expire',
      'logs.cleanup',
      'exports.sweep'
    ])
  })

  test('the settings each process runs with, never a password or key', async () => {
    await publishWorkerConfig()
    const { api, workers } = (await opsDev.call('GET', '/ops/system')).body.data.config
    expect(api.role).toBe('api')
    const setting = (name: string): string | undefined =>
      api.settings.find((s: { name: string }) => s.name === name)?.value
    expect(setting('MAX_IN_FLIGHT')).toBe(String(config.maxInFlight))
    // Where the database is, without who connects or with what
    expect(setting('DATABASE_URL')).toBe(whereTo(config.databaseUrl))
    // No credentials in any connection setting, no key settings at all
    const values: string[] = api.settings.map((s: { value: string }) => s.value)
    expect(values.some((v) => v.includes('@'))).toBe(false)
    // A web address given with a user and password shows without them
    expect(withoutCredentials('https://user:secret@ops.example.com')).toBe(
      'https://ops.example.com'
    )
    const db = new URL(config.databaseUrl)
    expect(values.some((v) => v.includes(`${db.username}:${db.password}`))).toBe(false)
    const names: string[] = api.settings.map((s: { name: string }) => s.name)
    for (const secret of ['MIGRATION_DATABASE_URL', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      expect(names).not.toContain(secret)
    }
    // The export worker's own, published in Redis
    expect(workers).toHaveLength(1)
    expect(workers[0]).toMatchObject({ role: 'exports' })
  })
})
