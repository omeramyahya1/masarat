// Support tickets from the company portal (services/support.ts): any member sends one and reads
// their own, with the developer's answer. The developer's side is in routes/ops.ts.
import { Hono } from 'hono'
import { ticketSchema } from '@amd/shared/schemas'
import { createTicket, listOwnTickets } from '../services/support'
import { send, type AppEnv } from '../http/context'
import { requireCompany } from '../http/company'
import { body, doc } from '../http/validate'

const S = 'Support'

export const supportRoutes = new Hono<AppEnv>()
  .use(...requireCompany)
  .get('/tickets', doc(S, "The member's own tickets, newest first"), async (c) =>
    send(c, { ok: true, data: await listOwnTickets(c.get('user')!.id) })
  )
  .post(
    '/tickets',
    doc(S, 'Send a ticket (2 in 10 minutes, 5 open at most)'),
    body(ticketSchema),
    async (c) => send(c, await createTicket(c.get('user')!, c.req.valid('json')))
  )
