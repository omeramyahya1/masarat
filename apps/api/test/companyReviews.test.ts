// Company verification: sign-up sends the TIN, the applicant's ID and two documents; the company
// is pending (no bills) until a supervisor approves it; a declined company reads the comment and
// sends its documents again; the TIN changes only through a new review.
import { beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { companies, getDb, vehicles, drivers } from '../src/db'
import {
  PASSWORD,
  SAMPLE_PDF,
  browser,
  resetData,
  signUpForm,
  signedIn,
  type Browser
} from './helpers'

let supervisor: Browser
let agent: Browser
let other: Browser
let owner: Browser
let companyId = 0
let draftId = 0

const verificationForm = (fields: Record<string, string>): FormData => {
  const form = signUpForm(fields)
  for (const key of ['fullName', 'username', 'phone', 'companyName', 'password']) form.delete(key)
  return form
}

// A cargo trip of the owner's company, saved as a draft: its id
async function draftTrip(): Promise<number> {
  const [vehicle] = await getDb()
    .insert(vehicles)
    .values({
      companyId,
      plateNumber: 'KH 1/12345',
      vehicleType: 'lorry',
      capacity: 30,
      capacityUnit: 'ton',
      registrationNo: 'R-1'
    })
    .returning()
  const [driver] = await getDb()
    .insert(drivers)
    .values({ companyId, name: 'Driver', phone: '+249911000111' })
    .returning()
  const reference = (await owner.call('GET', '/trips/reference')).body.data
  const city = (name: string): number =>
    reference.cities.find((c: { name: string }) => c.name === name).id
  // A new company has no branch yet
  const branch = await owner.call('POST', '/branches', {
    name: 'Main office',
    cityId: city('Khartoum'),
    active: true
  })
  expect(branch.status).toBe(200)
  const branches = (await owner.call('GET', '/branches')).body.data
  const now = new Date(Date.now() + 86_400_000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const at = (hours: number): string => {
    const d = new Date(now.getTime() + hours * 3_600_000)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`
  }
  const created = await owner.call('POST', '/trips', {
    branchId: branches[0]?.id,
    vehicleId: vehicle.id,
    originCityId: city('Khartoum'),
    destinationCityId: city('Port Sudan'),
    items: [
      {
        name: 'Cement',
        quantity: 10,
        unit: 'ton',
        cargoType: 'general_cargo',
        packingType: 'Bags',
        packageCount: 100,
        notes: null
      }
    ],
    departureAt: at(0),
    arrivalAt: at(20),
    tripKind: 'domestic',
    trailers: [],
    driverId: driver.id,
    shipper: { name: 'Sender', address: 'Khartoum', phone: '0911111111' },
    receiver: { name: 'Receiver', address: 'Port Sudan', phone: '0922222222' }
  })
  expect(created.status).toBe(200)
  return created.body.data.id
}

beforeAll(async () => {
  await resetData()
  supervisor = (await signedIn('approvals.supervisor', 'govt_supervisor', { fullName: 'Sup' })).b
  agent = (await signedIn('approvals.agent', 'govt_agent')).b
  other = (await signedIn('approvals.other', 'company_admin', { tin: 'TAKEN-1' })).b
})

describe('signing up', () => {
  test('a TIN, an ID number and both documents are required', async () => {
    const base = {
      fullName: 'Owner',
      username: 'pending.owner',
      phone: '0915000001',
      companyName: 'Pending Co',
      password: PASSWORD,
      address: 'Khartoum'
    }
    const refusals: [FormData, number, string][] = [
      [signUpForm({ ...base, tin: '' }), 400, 'missing_fields'],
      [signUpForm({ ...base, idNumber: '123' }), 400, 'invalid_id_number'],
      [signUpForm({ ...base, idType: 'passport', idNumber: '12' }), 400, 'invalid_id_number'],
      [signUpForm({ ...base, tin: 'TAKEN-1' }), 409, 'tin_taken'],
      [signUpForm(base, { idDocument: null }), 400, 'missing_fields'],
      [
        signUpForm(base, {
          taxCertificate: new File([new TextEncoder().encode('not a pdf')], 'cert.pdf')
        }),
        400,
        'invalid_document'
      ]
    ]
    for (const [form, status, error] of refusals) {
      const refused = await browser().call('POST', '/auth/signup', form)
      expect([refused.status, refused.body.error]).toEqual([status, error])
    }
    // Nothing was created by the refusals
    expect(await getDb().$count(companies, eq(companies.name, 'Pending Co'))).toBe(0)

    owner = browser()
    const created = await owner.call(
      'POST',
      '/auth/signup',
      signUpForm({ ...base, tin: 'TIN-PENDING', idNumber: '12345678901' })
    )
    expect(created.status).toBe(200)
    expect(created.body.user.company).toMatchObject({
      tin: 'TIN-PENDING',
      status: 'pending',
      reviewComment: null
    })
    companyId = created.body.user.company.id
  })

  test('a pending company uses the portal but can’t generate a bill', async () => {
    draftId = await draftTrip()
    const refused = await owner.call('POST', `/trips/${draftId}/bill`)
    expect([refused.status, refused.body.error]).toEqual([409, 'company_not_active'])
    const verification = (await owner.call('GET', '/company/verification')).body.data
    expect(verification).toMatchObject({
      status: 'pending',
      latest: { tin: 'TIN-PENDING', idType: 'national_id', decidedAt: null }
    })
    expect(verification.latest.documents.map((d: { docType: string }) => d.docType)).toEqual([
      'owner_id',
      'tax_certificate'
    ])
    // No ID number in the company's own view
    expect(JSON.stringify(verification)).not.toContain('12345678901')
    // And no new review while one is pending
    const again = await owner.call('POST', '/company/verification', verificationForm({}))
    expect([again.status, again.body.error]).toEqual([409, 'review_pending'])
  })
})

describe('the supervisor decides', () => {
  let reviewId = 0

  test('the pending review, its documents and the applicant’s ID', async () => {
    const list = (await supervisor.call('GET', '/govt/company-reviews?status=pending')).body.data
    expect(list.total).toBe(1)
    reviewId = list.rows[0].id
    expect(list.rows[0]).toMatchObject({
      companyName: 'Pending Co',
      tin: 'TIN-PENDING',
      idNumber: '12345678901',
      submittedBy: { username: 'pending.owner' }
    })
    const details = (await supervisor.call('GET', `/govt/company-reviews/${reviewId}`)).body.data
    expect(details.documents).toHaveLength(2)
    const file = await supervisor.call(
      'GET',
      `/govt/company-reviews/documents/${details.documents[0].id}/file`
    )
    expect(file.status).toBe(200)
    expect(new Uint8Array(file.body as ArrayBuffer)).toEqual(SAMPLE_PDF)
  })

  test('only reviewers reach it', async () => {
    for (const b of [agent, owner, other]) {
      expect((await b.call('GET', '/govt/company-reviews')).status).toBe(403)
      expect((await b.call('POST', `/govt/company-reviews/${reviewId}/approve`, {})).status).toBe(
        403
      )
    }
  })

  test('a decline needs a comment; the company reads it and sends its documents again', async () => {
    const noComment = await supervisor.call('POST', `/govt/company-reviews/${reviewId}/decline`, {
      comment: ' '
    })
    expect(noComment.body.error).toBe('invalid_comment')
    const declined = await supervisor.call('POST', `/govt/company-reviews/${reviewId}/decline`, {
      comment: 'The certificate is unreadable.'
    })
    expect(declined.body.data.review).toMatchObject({ status: 'declined', decidedBy: 'Sup' })
    // Decided once
    const twice = await supervisor.call('POST', `/govt/company-reviews/${reviewId}/approve`, {})
    expect([twice.status, twice.body.error]).toEqual([409, 'review_closed'])

    const me = (await owner.call('GET', '/auth/me')).body.user
    expect(me.company).toMatchObject({
      status: 'declined',
      reviewComment: 'The certificate is unreadable.'
    })
    expect(me.approvalNotice).toBe(false)

    const resent = await owner.call(
      'POST',
      '/company/verification',
      verificationForm({ tin: 'TIN-PENDING-2', idNumber: '12345678901' })
    )
    expect(resent.status).toBe(200)
    const after = (await owner.call('GET', '/auth/me')).body.user.company
    expect(after).toMatchObject({ status: 'pending', tin: 'TIN-PENDING-2', reviewComment: null })
  })

  test('approved: the member is told once, and the company bills', async () => {
    const list = (await supervisor.call('GET', '/govt/company-reviews')).body.data
    expect(list.rows.map((r: { status: string }) => r.status)).toEqual(['pending', 'declined'])
    const details = (await supervisor.call('GET', `/govt/company-reviews/${list.rows[0].id}`)).body
      .data
    expect(details.history.map((r: { status: string }) => r.status)).toEqual(['declined'])
    const approved = await supervisor.call(
      'POST',
      `/govt/company-reviews/${list.rows[0].id}/approve`,
      {}
    )
    expect(approved.body.data.review.status).toBe('approved')

    const me = (await owner.call('GET', '/auth/me')).body.user
    expect(me.company.status).toBe('approved')
    expect(me.approvalNotice).toBe(true)
    expect((await owner.call('POST', '/auth/approval-seen')).status).toBe(200)
    expect((await owner.call('GET', '/auth/me')).body.user.approvalNotice).toBe(false)

    const billed = await owner.call('POST', `/trips/${draftId}/bill`)
    expect(billed.status).toBe(200)
    expect(billed.body.data.trip.carrier?.tin).toBe('TIN-PENDING-2')
  })

  test('an approved company changes its TIN only through a new review', async () => {
    expect(
      (
        await owner.call('PUT', '/company', {
          name: 'Pending Co',
          address: 'Khartoum',
          tin: 'OTHER'
        })
      ).body.error
    ).toBe('tin_locked')
    const taken = await owner.call(
      'POST',
      '/company/verification',
      verificationForm({ tin: 'TAKEN-1' })
    )
    expect([taken.status, taken.body.error]).toEqual([409, 'tin_taken'])
    const changed = await owner.call(
      'POST',
      '/company/verification',
      verificationForm({ tin: 'TIN-NEW' })
    )
    expect(changed.status).toBe(200)
    expect((await owner.call('GET', '/auth/me')).body.user.company).toMatchObject({
      status: 'pending',
      tin: 'TIN-NEW'
    })
  })
})
