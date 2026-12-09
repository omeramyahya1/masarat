// Support tickets: a company member asks AMD's developer for help (a declined account, a problem
// with the system), and the developer (ops.amd.gov.sd, `ops.support`) resolves it with a note the
// member reads. Sent from the company portal's Support section, or from the popup that tells a
// company its account was declined.

export const TICKET_STATUSES = ['open', 'resolved'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]

export const MAX_TICKET_SUBJECT = 120
export const MAX_TICKET_MESSAGE = 2_000
export const MAX_TICKET_RESOLUTION = 1_000
// At most 2 tickets per account in 10 minutes, and 5 open at once
export const TICKET_RATE = { count: 2, windowMs: 10 * 60 * 1000 }
export const MAX_OPEN_TICKETS = 5

export interface TicketInput {
  subject: string
  // Optional: a number to call back on (any country)
  phone: string | null
  message: string
}

export interface TicketRecord {
  id: number
  // The account that sent it, as it was then
  username: string
  fullName: string
  companyName: string | null
  subject: string
  phone: string | null
  message: string
  status: TicketStatus
  createdAt: number
  resolvedAt: number | null
  // The developer's answer, read by the member
  resolutionNote: string | null
}

export interface TicketListQuery {
  status?: TicketStatus
  page?: number
  pageSize?: number
}

export interface ResolveTicketInput {
  note: string
}

export type SupportErrorCode =
  | 'invalid_ticket'
  | 'too_many_tickets'
  | 'too_many_open_tickets'
  | 'ticket_not_found'
  | 'ticket_closed'
  | 'invalid_resolution'

export type SupportResult<T> = { ok: true; data: T } | { ok: false; error: SupportErrorCode }
