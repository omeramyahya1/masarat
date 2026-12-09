// The platform operators' portal (ops.amd.gov.sd): AMD's own side, apart from the government.
// Its two accounts are the platform admin (ops_admin: the figures, the manifest fee, the monthly
// statement) and the developer (ops_dev: the system's health); each route needs its permission
// (packages/shared/src/permissions.ts).
import { Hono } from 'hono'
import { isStatementMonth } from '@amd/shared/ops'
import {
  manifestFeeSchema,
  opsFiguresQuerySchema,
  resolveTicketSchema,
  statementSchema,
  ticketListQuerySchema
} from '@amd/shared/schemas'
import { listTickets, resolveTicket } from '../services/support'
import {
  cancelExport,
  exportFile,
  exportStatus,
  latestExport,
  queueStatement
} from '../services/exportQueue'
import { opsOverview, opsReference, opsTrips } from '../services/opsFigures'
import { manifestFeeView, updateManifestFee } from '../services/opsFee'
import { opsSystem } from '../services/opsSystem'
import { objectStore } from '../services/storage'
import { fail, idParam, send, type AppEnv } from '../http/context'
import { download, exportId } from '../http/exports'
import { requireKind, requirePermission, requireUser } from '../http/middleware'
import { body, doc, query } from '../http/validate'

const O = 'Ops'

export const opsRoutes = new Hono<AppEnv>()
  .use(requireUser(), requireKind('ops'))
  // --- The platform admin's figures (from aggregates; cached a minute) ---
  .get(
    '/overview',
    doc(O, 'Revenue, the platform fee, the government fees, bills and growth for a period'),
    requirePermission('ops.business'),
    query(opsFiguresQuerySchema),
    async (c) => send(c, { ok: true, data: await opsOverview(c.req.valid('query').period) })
  )
  .get(
    '/trips',
    doc(O, 'Trips booked from and to each city or state, by status, for a period'),
    requirePermission('ops.business'),
    query(opsFiguresQuerySchema),
    async (c) => {
      const { period, level } = c.req.valid('query')
      return send(c, { ok: true, data: await opsTrips(period, level) })
    }
  )
  .get(
    '/reference',
    doc(O, 'Cities (with their coordinates) and states, for the trips table and map'),
    requirePermission('ops.business'),
    async (c) => send(c, { ok: true, data: await opsReference() })
  )
  // --- The manifest fee: only the platform admin sets it; each change is logged under them ---
  .get(
    '/manifest-fee',
    doc(O, 'The manifest fee and its changes'),
    requirePermission('ops.fee'),
    async (c) => send(c, await manifestFeeView())
  )
  .put(
    '/manifest-fee',
    doc(O, 'Change the manifest fee'),
    requirePermission('ops.fee'),
    body(manifestFeeSchema),
    async (c) => send(c, await updateManifestFee(c.get('user')!.id, c.req.valid('json')))
  )
  // --- The monthly revenue statement, built by the export worker like an export ---
  .post(
    '/statements',
    doc(O, 'Queue the revenue statement of a month'),
    requirePermission('ops.statements'),
    body(statementSchema),
    async (c) => {
      const input = c.req.valid('json')
      if (!isStatementMonth(input.month)) return fail(c, 'invalid_month')
      const result = await queueStatement(c.get('user')!.id, input)
      return result.ok ? c.json(result, 202) : fail(c, result.error)
    }
  )
  .get(
    '/statements/current',
    doc(O, "The account's latest statement, if it's still kept"),
    requirePermission('ops.statements'),
    async (c) => send(c, { ok: true, data: await latestExport(c.get('user')!.id) })
  )
  .get(
    '/statements/:id',
    doc(O, "A statement's progress"),
    requirePermission('ops.statements'),
    async (c) => {
      const id = exportId(c.req.param('id'))
      if (!id) return fail(c, 'export_not_found')
      const result = await exportStatus(c.get('user')!.id, id)
      return result.ok ? send(c, result) : fail(c, result.error)
    }
  )
  .get(
    '/statements/:id/file',
    doc(O, "A finished statement's workbook"),
    requirePermission('ops.statements'),
    async (c) => {
      const id = exportId(c.req.param('id'))
      if (!id) return fail(c, 'export_not_found')
      const result = await exportFile(c.get('user')!.id, id)
      if (!result.ok) return fail(c, result.error)
      const stream = await objectStore.stream(result.data.key)
      if (!stream) return fail(c, 'export_not_found')
      return download(result.data.name, stream, result.data.rows)
    }
  )
  .delete(
    '/statements/:id',
    doc(O, 'Cancel a statement that is queued or being prepared'),
    requirePermission('ops.statements'),
    async (c) => {
      const id = exportId(c.req.param('id'))
      if (!id) return fail(c, 'export_not_found')
      const result = await cancelExport(c.get('user')!.id, id)
      return result.ok ? send(c, result) : fail(c, result.error)
    }
  )
  // --- The developer's status page (cached 15 s) ---
  .get(
    '/system',
    doc(O, "Sessions, the database, Redis, the export queue and the jobs' last runs"),
    requirePermission('ops.system'),
    async (c) => send(c, { ok: true, data: await opsSystem() })
  )
  // --- The developer: the companies' support tickets ---
  .get(
    '/tickets',
    doc(O, 'Support tickets, newest first (paged, by status)'),
    requirePermission('ops.support'),
    query(ticketListQuerySchema),
    async (c) => send(c, { ok: true, data: await listTickets(c.req.valid('query')) })
  )
  .post(
    '/tickets/:id/resolve',
    doc(O, 'Resolve a ticket with a note the member reads'),
    requirePermission('ops.support'),
    body(resolveTicketSchema),
    async (c) => {
      const id = idParam(c)
      if (id === null) return fail(c, 'ticket_not_found')
      return send(c, await resolveTicket(id, c.get('user')!.id, c.req.valid('json')))
    }
  )
