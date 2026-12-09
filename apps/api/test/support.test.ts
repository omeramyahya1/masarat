// Support tickets: a company member sends them (2 in 10 minutes, 5 open at most) and reads their
// own; the developer lists and resolves them; nobody else reaches either side.
import { beforeAll, describe, expect, test } from 'bun:test'
import { getDb, supportTickets } from '../src/db'
import { resetData, signedIn, type Browser } from './helpers'

let member: Browser
let colleague: Browser
let developer: Browser
let platformAdmin: Browser
let govt: Browser

const ticket = (n: number): { subject: string; phone: string | null; message: string } => ({
  subject: `Question ${n}`,
  phone: null,
  message: `Our account was declined (${n}). What should we send?`
})

// Moves an account's tickets back in time, out of the 10-minute window
const age = async (minutes: number): Promise<void> => {
  await getDb()
    .update(supportTickets)
    .set({ createdAt: new Date(Date.now() - minutes * 60_000) })
}

beforeAll(async () => {
  await resetData()
  member = (await signedIn('support.member', 'company_admin', { companyName: 'Help Co' })).b
  colleague = (await signedIn('support.clerk', 'company_admin', { companyName: 'Other Co' })).b
  developer = (await signedIn('support.dev', 'ops_dev', { fullName: 'Dev Person' })).b
  platformAdmin = (await signedIn('support.admin', 'ops_admin')).b
  govt = (await signedIn('support.govt', 'govt_admin')).b
})

describe('sending a ticket', () => {
  test('a member sends one with their username, and reads it back', async () => {
    const sent = await member.call('POST', '/support/tickets', {
      ...ticket(1),
      phone: '0912 345 678'
    })
    expect(sent.status).toBe(200)
    expect(sent.body.data).toMatchObject({
      username: 'support.member',
      companyName: 'Help Co',
      subject: 'Question 1',
      phone: '0912345678',
      status: 'open',
      resolutionNote: null
    })
    const mine = (await member.call('GET', '/support/tickets')).body.data
    expect(mine.map((t: { subject: string }) => t.subject)).toEqual(['Question 1'])
    // Another company's member doesn't see it
    expect((await colleague.call('GET', '/support/tickets')).body.data).toEqual([])
  })

  test('a subject and a message are needed; a phone, if given, must be one', async () => {
    for (const input of [
      { ...ticket(9), subject: '  ' },
      { ...ticket(9), message: '' },
      { ...ticket(9), phone: 'call me' }
    ]) {
      const refused = await colleague.call('POST', '/support/tickets', input)
      expect([refused.status, refused.body.error]).toEqual([400, 'invalid_ticket'])
    }
    expect((await colleague.call('POST', '/support/tickets', { subject: 'x' })).body.error).toBe(
      'invalid_request'
    )
  })

  test('2 tickets in 10 minutes, and 5 open at once', async () => {
    expect((await member.call('POST', '/support/tickets', ticket(2))).status).toBe(200)
    const third = await member.call('POST', '/support/tickets', ticket(3))
    expect([third.status, third.body.error]).toEqual([429, 'too_many_tickets'])
    await age(11)
    expect((await member.call('POST', '/support/tickets', ticket(3))).status).toBe(200)
    expect((await member.call('POST', '/support/tickets', ticket(4))).status).toBe(200)
    await age(11)
    expect((await member.call('POST', '/support/tickets', ticket(5))).status).toBe(200)
    const sixth = await member.call('POST', '/support/tickets', ticket(6))
    expect([sixth.status, sixth.body.error]).toEqual([409, 'too_many_open_tickets'])
  })
})

describe('resolving', () => {
  test('the developer lists the open ones and answers one; the member reads the answer', async () => {
    const open = (await developer.call('GET', '/ops/tickets')).body.data
    expect(open.total).toBe(5)
    expect(open.rows[0]).toMatchObject({ username: 'support.member', status: 'open' })
    const id = open.rows.find((t: { subject: string }) => t.subject === 'Question 1').id
    const resolved = await developer.call('POST', `/ops/tickets/${id}/resolve`, {
      note: 'Upload the tax certificate again, clearly scanned.'
    })
    expect(resolved.body.data).toMatchObject({ status: 'resolved' })
    expect(typeof resolved.body.data.resolvedAt).toBe('number')
    const again = await developer.call('POST', `/ops/tickets/${id}/resolve`, { note: 'Again' })
    expect([again.status, again.body.error]).toEqual([409, 'ticket_closed'])
    expect(
      (await developer.call('POST', '/ops/tickets/999999/resolve', { note: 'x' })).status
    ).toBe(404)
    expect(
      (await developer.call('POST', `/ops/tickets/${id}/resolve`, { note: ' ' })).body.error
    ).toBe('invalid_resolution')

    const mine = (await member.call('GET', '/support/tickets')).body.data
    expect(mine.find((t: { id: number }) => t.id === id)).toMatchObject({
      status: 'resolved',
      resolutionNote: 'Upload the tax certificate again, clearly scanned.'
    })
    // One fewer open: the member may send another (once the 10 minutes have passed)
    await age(11)
    expect((await member.call('POST', '/support/tickets', ticket(7))).status).toBe(200)
    const resolvedOnly = (await developer.call('GET', '/ops/tickets?status=resolved')).body.data
    expect(resolvedOnly.total).toBe(1)
  })

  test('only the developer reaches the tickets; only companies send them', async () => {
    for (const b of [platformAdmin, govt, member]) {
      expect((await b.call('GET', '/ops/tickets')).status).toBe(403)
    }
    for (const b of [developer, govt]) {
      expect((await b.call('GET', '/support/tickets')).status).toBe(403)
      expect((await b.call('POST', '/support/tickets', ticket(8))).status).toBe(403)
    }
  })
})
