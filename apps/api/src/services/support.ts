// Support tickets (packages/shared/src/support.ts): a company member writes to AMD's developer,
// who resolves the ticket with a note the member reads. Each account may send 2 tickets in 10
// minutes and have 5 open at once; both are counted under a lock on the account's row, so two
// tickets sent at once can't both slip past them.
import { and, count, desc, eq, gte, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { companies, getDb, supportTickets, users } from '../db'
import type { AuthUser } from '@amd/shared/auth'
import { normalizePhone } from '@amd/shared/fleet'
import { DEFAULT_PAGE_SIZE, isPageSize, type Page } from '@amd/shared/paging'
import {
  MAX_OPEN_TICKETS,
  MAX_TICKET_MESSAGE,
  MAX_TICKET_RESOLUTION,
  MAX_TICKET_SUBJECT,
  TICKET_RATE,
  type ResolveTicketInput,
  type SupportResult,
  type TicketInput,
  type TicketListQuery,
  type TicketRecord
} from '@amd/shared/support'

type Result<T> = SupportResult<T>

const sender = alias(users, 'ticket_sender')

const ticketColumns = {
  id: supportTickets.id,
  username: supportTickets.username,
  fullName: sender.fullName,
  companyName: companies.name,
  subject: supportTickets.subject,
  phone: supportTickets.phone,
  message: supportTickets.message,
  status: supportTickets.status,
  createdAt: supportTickets.createdAt,
  resolvedAt: supportTickets.resolvedAt,
  resolutionNote: supportTickets.resolutionNote
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- a query builder's type
const selectTickets = () =>
  getDb()
    .select(ticketColumns)
    .from(supportTickets)
    .innerJoin(sender, eq(supportTickets.userId, sender.id))
    .leftJoin(companies, eq(supportTickets.companyId, companies.id))

type TicketRow = Awaited<ReturnType<typeof selectTickets>>[number]

const toRecord = (row: TicketRow): TicketRecord => ({
  ...row,
  createdAt: row.createdAt.getTime(),
  resolvedAt: row.resolvedAt?.getTime() ?? null
})

export async function createTicket(
  user: AuthUser,
  input: TicketInput
): Promise<Result<TicketRecord>> {
  const subject = input.subject.trim()
  const message = input.message.trim()
  const rawPhone = input.phone?.trim() ?? ''
  const phone = rawPhone === '' ? null : normalizePhone(rawPhone)
  if (
    !subject ||
    !message ||
    subject.length > MAX_TICKET_SUBJECT ||
    message.length > MAX_TICKET_MESSAGE ||
    (rawPhone !== '' && phone === null)
  )
    return { ok: false, error: 'invalid_ticket' }

  const created = await getDb().transaction(async (tx): Promise<Result<number>> => {
    // The account's row, locked: its tickets are counted and written one sender at a time
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update')
    const since = new Date(Date.now() - TICKET_RATE.windowMs)
    const [[recent], [open]] = await Promise.all([
      tx
        .select({ value: count() })
        .from(supportTickets)
        .where(and(eq(supportTickets.userId, user.id), gte(supportTickets.createdAt, since))),
      tx
        .select({ value: count() })
        .from(supportTickets)
        .where(and(eq(supportTickets.userId, user.id), eq(supportTickets.status, 'open')))
    ])
    if (recent.value >= TICKET_RATE.count) return { ok: false, error: 'too_many_tickets' }
    if (open.value >= MAX_OPEN_TICKETS) return { ok: false, error: 'too_many_open_tickets' }
    const [row] = await tx
      .insert(supportTickets)
      .values({
        userId: user.id,
        companyId: user.company?.id ?? null,
        username: user.username,
        subject,
        phone,
        message
      })
      .returning({ id: supportTickets.id })
    return { ok: true, data: row.id }
  })
  if (!created.ok) return created
  const [row] = await selectTickets().where(eq(supportTickets.id, created.data))
  return { ok: true, data: toRecord(row) }
}

// The member's own tickets, newest first (open and resolved)
export async function listOwnTickets(userId: number): Promise<TicketRecord[]> {
  const rows = await selectTickets()
    .where(eq(supportTickets.userId, userId))
    .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id))
    .limit(50)
  return rows.map((row) => toRecord(row))
}

// The developer's list: newest first, optionally of one status, a page at a time
export async function listTickets(query: TicketListQuery): Promise<Page<TicketRecord>> {
  const pageSize = isPageSize(query.pageSize) ? query.pageSize : DEFAULT_PAGE_SIZE
  const where = query.status ? eq(supportTickets.status, query.status) : undefined
  const db = getDb()
  const [[{ total }], [{ overall }]] = await Promise.all([
    db.select({ total: count() }).from(supportTickets).where(where),
    db.select({ overall: count() }).from(supportTickets)
  ])
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), pages)
  const rows = await selectTickets()
    .where(where)
    .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
  return { rows: rows.map((row) => toRecord(row)), total, overall, page, pageSize }
}

// The developer resolves an open ticket with a note for the member
export async function resolveTicket(
  ticketId: number,
  developerId: number,
  input: ResolveTicketInput
): Promise<Result<TicketRecord>> {
  const note = input.note.trim()
  if (!note || note.length > MAX_TICKET_RESOLUTION)
    return { ok: false, error: 'invalid_resolution' }
  const resolved = await getDb()
    .update(supportTickets)
    .set({
      status: 'resolved',
      resolvedBy: developerId,
      resolvedAt: sql`now()`,
      resolutionNote: note
    })
    .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.status, 'open')))
    .returning({ id: supportTickets.id })
  if (resolved.length === 0) {
    const [exists] = await getDb()
      .select({ id: supportTickets.id })
      .from(supportTickets)
      .where(eq(supportTickets.id, ticketId))
    return { ok: false, error: exists ? 'ticket_closed' : 'ticket_not_found' }
  }
  const [row] = await selectTickets().where(eq(supportTickets.id, ticketId))
  return { ok: true, data: toRecord(row) }
}
