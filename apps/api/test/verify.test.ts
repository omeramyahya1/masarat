// The public verify page's API: what a scanned QR code opens
import { beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { certificates, getDb } from '../src/db'
import { ensureDemoData } from '../src/services/demoData'
import { verifyManifest } from '../src/services/verify'
import { verifyUrl } from '@amd/shared/billing'
import { browser, resetData, signedIn } from './helpers'

let token: string
let validUntil: Date

beforeAll(async () => {
  await resetData()
  await ensureDemoData()
  const [certificate] = await getDb().select().from(certificates).limit(1)
  token = certificate.qrToken
  validUntil = certificate.validUntil
}, 60_000)

describe('verify', () => {
  test('the QR holds the site link with the token', () => {
    expect(verifyUrl('https://amd.gov.sd/', token)).toBe(`https://amd.gov.sd/verify/${token}`)
  })

  test('anyone can check a manifest, signed out, and sees no personal details', async () => {
    const result = await browser().call('GET', `/verify/${token}`)
    expect(result.status).toBe(200)
    const data = result.body.data
    expect(data.manifestNo).toMatch(/^MNF-/)
    expect(data.certificateNo).toMatch(/^MSR-/)
    expect(Object.keys(data).sort()).toEqual(
      [
        'amountPaid',
        'carrierName',
        'certificateNo',
        'checkedAt',
        'destination',
        'issuedAt',
        'manifestNo',
        'origin',
        'plateNumber',
        'status',
        'departureAt',
        'arrivalAt',
        'passengers',
        'revokedAt',
        'tripKind',
        'underReview',
        'validUntil'
      ].sort()
    )
  })

  test('valid until the end of its date, expired after', async () => {
    const before = await verifyManifest(token, new Date(validUntil.getTime() - 1000))
    const after = await verifyManifest(token, new Date(validUntil.getTime() + 1000))
    expect(before.ok && before.data.status).toBe('valid')
    expect(after.ok && after.data.status).toBe('expired')
  })

  test('unknown or malformed tokens are not found', async () => {
    expect((await browser().call('GET', `/verify/${'0'.repeat(32)}`)).status).toBe(404)
    expect((await browser().call('GET', '/verify/not-a-token')).status).toBe(404)
  })

  test('a token stops working if its certificate is gone', async () => {
    const [other] = await getDb().select().from(certificates).limit(1).offset(1)
    await getDb()
      .update(certificates)
      .set({ qrToken: 'f'.repeat(32) })
      .where(eq(certificates.id, other.id))
    expect((await browser().call('GET', `/verify/${other.qrToken}`)).status).toBe(404)
  })

  test('too many checks from one address are slowed down', async () => {
    const { config } = await import('../src/config')
    const { getRedis } = await import('../src/services/redis')
    // The real limit for this test (the others run with a high one), in a fresh window
    const clear = async (): Promise<void> => {
      const keys = (await getRedis().send('KEYS', ['rate:verify:*'])) as string[]
      if (keys.length) await getRedis().del(...keys)
    }
    await clear()
    config.verifyRateLimit = 60
    try {
      const b = browser()
      let last = 0
      for (let i = 0; i < 70; i++) last = (await b.call('GET', `/verify/${token}`)).status
      expect(last).toBe(429)
    } finally {
      config.verifyRateLimit = 100_000
      await clear()
    }
  })
})

describe('checkpoint officers', () => {
  test('a signed-in officer opens the full manifest by its QR code or its number', async () => {
    const officer = (await signedIn('checkpoint.one', 'govt_officer')).b
    const me = (await officer.call('GET', '/auth/me')).body.user
    expect(me.permissions).toEqual(['govt.checkpoint'])

    const byToken = await officer.call('GET', `/govt/checkpoint/token/${token}`)
    expect(byToken.status).toBe(200)
    const details = byToken.body.data
    expect(details.certificate.manifestNo).toMatch(/^(MNF|PSG)-/)
    expect(details.payment.status).toBe('paid')
    // The driver and the load, which the public page never shows; not the company's uploads
    expect(details.trip.driverName).toBeTruthy()
    expect(details.trip.documents).toEqual([])
    expect(details.reports).toEqual([])

    for (const number of [
      details.certificate.manifestNo,
      details.certificate.manifestNo.toLowerCase(),
      details.certificate.certificateNo
    ]) {
      const byNumber = await officer.call('GET', `/govt/checkpoint/number/${number}`)
      expect(byNumber.body.data?.trip.id).toBe(details.trip.id)
    }
    for (const path of [
      '/govt/checkpoint/token/not-a-token',
      `/govt/checkpoint/token/${'0'.repeat(32)}`,
      '/govt/checkpoint/number/MNF-2026-999999',
      '/govt/checkpoint/number/hello'
    ]) {
      expect((await officer.call('GET', path)).status).toBe(404)
    }
  })

  test('an officer reaches nothing else, and only officers and the admin reach the checkpoint', async () => {
    const officer = (await signedIn('checkpoint.two', 'govt_officer')).b
    for (const path of ['/govt/search?query=nile', '/govt/activity/trips', '/govt/reports']) {
      expect((await officer.call('GET', path)).status).toBe(403)
    }
    const agent = (await signedIn('checkpoint.agent', 'govt_agent')).b
    const owner = (await signedIn('checkpoint.owner', 'company_admin')).b
    for (const b of [agent, owner]) {
      expect((await b.call('GET', `/govt/checkpoint/token/${token}`)).status).toBe(403)
    }
    expect((await browser().call('GET', `/govt/checkpoint/token/${token}`)).status).toBe(401)
  })
})
