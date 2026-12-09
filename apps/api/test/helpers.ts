import { and, eq, isNull, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { branches, cities, getDb, roles, users } from '../src/db'
import { config } from '../src/config'

// The owner's connection, for what the API's role may not do (TRUNCATE)
const owner = drizzle(
  postgres(config.migrationDatabaseUrl, { max: 1, idle_timeout: 1, onnotice: () => {} })
)

// Empties every table except the reference data the migrations seeded (the government's roles
// among it)
export async function resetData(): Promise<void> {
  await owner.execute(sql`
    truncate sessions, login_attempts, support_tickets, esali_sim_bills, certificates, payments, manifest_charges,
      trip_documents, manifest_trailers, manifest_cargo_items, manifests, vehicles, drivers,
      charge_changes, pricing_changes, daily_revenue, people, trip_decisions, trip_reports, users,
      archive.certificates, archive.payments, archive.manifest_charges, archive.trip_documents,
      archive.trip_passengers, archive.manifest_trailers, archive.manifest_cargo_items,
      archive.manifests restart identity cascade
  `)
  await getDb().execute(sql`delete from roles where company_id is not null`)
  await getDb().execute(sql`delete from branches`)
  await getDb().execute(sql`delete from companies`)
  // Back to the four built-in charges as seeded
  await getDb().execute(sql`delete from charges where not builtin`)
  await getDb().execute(sql`
    update charges set active = true, kind = d.kind,
      cargo_value = d.value, passenger_value = d.value, name = d.name, name_ar = d.name_ar
    from (values
      ('vat', 'percent', 1700, 'Value added tax', 'ضريبة القيمة المضافة'),
      ('business_profit', 'percent', 300, 'Business profit tax', 'ضريبة أرباح الأعمال'),
      ('locality', 'percent', 200, 'Locality tax', 'الضريبة المحلية'),
      ('manifest_fee', 'percent', 200, 'Manifest fee', 'رسوم المنفيست')
    ) as d(code, kind, value, name, name_ar)
    where charges.code = d.code
  `)
  // And the pricing rates as seeded
  await getDb().execute(sql`
    update pricing_rates set rate_per_km = d.rate, per_quantity = d.per
    from (values
      ('fuel', 2000, 1000), ('containers', 2000, 1), ('general_cargo', 2000, 1),
      ('liquids', 2000, 1000), ('passenger', 80, 1)
    ) as d(code, rate, per)
    where pricing_rates.code = d.code
  `)
}

// A different Sudanese mobile number for every account a test creates (phones are unique)
let phoneCounter = 0
export const nextPhone = (): string => `+24991${String(++phoneCounter).padStart(7, '0')}`

export type AccountRole =
  | 'company_admin'
  | 'clerk'
  | 'accountant'
  | 'govt_admin'
  | 'govt_supervisor'
  | 'govt_agent'
  | 'govt_officer'
  | 'ops_admin'
  | 'ops_dev'

// The account kind a built-in role belongs to
const kindOf = (role: AccountRole): 'company' | 'govt' | 'ops' =>
  role.startsWith('govt_') ? 'govt' : role.startsWith('ops_') ? 'ops' : 'company'

// Each portal's origin, as the web apps call the API from
const ORIGINS = {
  company: 'http://localhost:5173',
  govt: 'http://localhost:5174',
  ops: 'http://localhost:5176'
} as const

export interface AccountOptions {
  // Join this company; without it a company member gets a new company (with one branch)
  companyId?: number
  companyName?: string
  address?: string | null
  tin?: string | null
  // Approved unless told (a company signing up is pending)
  companyStatus?: 'pending' | 'approved' | 'declined'
  // A clerk's branch; the company's first one by default
  branchId?: number
  fullName?: string
  passwordHash?: string
  disabledAt?: Date
}

export interface Account {
  id: number
  companyId: number | null
  branchId: number | null
}

let tinCounter = 0

// An account with the given built-in role, written straight to the database
export async function createUser(
  username: string,
  role: AccountRole,
  options: AccountOptions = {}
): Promise<Account> {
  const db = getDb()
  const kind = kindOf(role)
  let companyId: number | null = null
  let branchId: number | null = null
  let roleId: number
  if (kind !== 'company') {
    const [found] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(isNull(roles.companyId), eq(roles.key, role)))
    roleId = found.id
  } else {
    companyId = options.companyId ?? null
    if (companyId === null) {
      const { createCompany } = await import('../src/services/companies')
      const { company } = await createCompany(db, {
        name: options.companyName ?? `${username} Co.`,
        address: options.address === undefined ? 'Khartoum' : options.address,
        // A TIN is unique among the real companies
        tin:
          options.tin === undefined ? `300${String(++tinCounter).padStart(6, '0')}` : options.tin,
        status: options.companyStatus ?? 'approved'
      })
      companyId = company.id
      const [city] = await db.select({ id: cities.id }).from(cities).limit(1)
      await db.insert(branches).values({ companyId, name: 'Main office', cityId: city.id })
    }
    const [found] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), eq(roles.key, role)))
    roleId = found.id
    if (role === 'clerk') {
      const [first] = await db
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.companyId, companyId))
        .orderBy(branches.id)
        .limit(1)
      branchId = options.branchId ?? first.id
    }
  }
  const [user] = await db
    .insert(users)
    .values({
      username,
      kind,
      companyId,
      roleId,
      branchId,
      fullName: options.fullName ?? username,
      passwordHash: options.passwordHash ?? 'x',
      phone: nextPhone(),
      disabledAt: options.disabledAt ?? null
    })
    .returning({ id: users.id })
  return { id: user.id, companyId, branchId }
}

// Calls the API like one of the web apps: from an allowed origin, with the session cookie
export const ORIGIN = 'http://localhost:5175'

export interface Browser {
  cookie: string
  call: (
    method: string,
    path: string,
    body?: unknown
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are checked field by field
  ) => Promise<{ status: number; body: any; headers: Headers }>
}

export function browser(origin = ORIGIN): Browser {
  const self: Browser = {
    cookie: '',
    async call(method, path, body) {
      const { app } = await import('../src/app')
      const form = body instanceof FormData
      const response = await app.request(path, {
        method,
        headers: {
          Origin: origin,
          ...(self.cookie ? { Cookie: self.cookie } : {}),
          ...(body === undefined || form ? {} : { 'Content-Type': 'application/json' })
        },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body)
      })
      const setCookie = response.headers.get('set-cookie')
      if (setCookie) {
        const [pair] = setCookie.split(';')
        self.cookie = pair.endsWith('=') ? '' : pair
      }
      const json = response.headers.get('content-type')?.includes('application/json')
      return {
        status: response.status,
        body: json ? await response.json() : await response.arrayBuffer(),
        headers: response.headers
      }
    }
  }
  return self
}

export const PASSWORD = 'correct-horse'

// A small valid PDF (its first bytes are what the upload checks look at)
export const SAMPLE_PDF = new TextEncoder().encode('%PDF-1.4\n%sample\n%%EOF\n')

let signUpCounter = 0

// Sign-up's multipart form: the fields given, a unique TIN and a national ID unless given, and
// the two documents (sample PDFs unless given)
export function signUpForm(
  fields: Record<string, string | undefined>,
  files: { idDocument?: File | null; taxCertificate?: File | null } = {}
): FormData {
  const n = String(++signUpCounter).padStart(4, '0')
  const form = new FormData()
  const values: Record<string, string | undefined> = {
    tin: `TIN-${n}`,
    idType: 'national_id',
    idNumber: `1234567${n}`,
    ...fields
  }
  for (const [key, value] of Object.entries(values)) if (value !== undefined) form.set(key, value)
  const pdf = (name: string): File => new File([SAMPLE_PDF], name, { type: 'application/pdf' })
  if (files.idDocument !== null) form.set('idDocument', files.idDocument ?? pdf('id.pdf'))
  if (files.taxCertificate !== null)
    form.set('taxCertificate', files.taxCertificate ?? pdf('tax-certificate.pdf'))
  return form
}

// An account with PASSWORD, signed in from a fresh browser
export async function signedIn(
  username: string,
  role: AccountRole,
  options: AccountOptions = {}
): Promise<{ b: Browser } & Account> {
  const { hashPassword } = await import('../src/services/auth')
  const account = await createUser(username, role, {
    passwordHash: await hashPassword(PASSWORD),
    ...options
  })
  const b = browser(ORIGINS[kindOf(role)])
  await b.call('POST', '/auth/login', { username, password: PASSWORD })
  return { b, ...account }
}

// An export the way the portal runs one: queued through the API, prepared by the export worker
// (run here, in this process, until the queue is empty), then its file downloaded. Answers the
// file's response, or, when the export failed or was refused, its job (`status: 'failed'`) or the
// queue's refusal.
export async function exportThrough(
  b: Browser,
  input: unknown,
  // Where it's queued: the government's exports, or the platform admin's statements
  base = '/govt/exports'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- checked field by field
): Promise<{ status: number | 'failed'; body: any; headers: Headers }> {
  const queued = await b.call('POST', base, input)
  if (queued.status !== 202) return queued
  const { drainExports } = await import('../src/services/exportWorker')
  await drainExports()
  const job = await b.call('GET', `${base}/${queued.body.data.id}`)
  if (job.body.data.status !== 'done')
    return { status: 'failed', body: job.body.data, headers: job.headers }
  return b.call('GET', `${base}/${queued.body.data.id}/file`)
}
