// The government portal: reference data, the dashboard, the search across every company, any trip
// read-only with its attachments, the tax settings, the data export, and the demo regenerate
import { Hono } from 'hono'
import {
  activityQuerySchema,
  cancelTripSchema,
  chargeSchema,
  dashboardRequestSchema,
  exportSchema,
  govtSearchQuerySchema,
  pricingRateSchema,
  settingsSchema
} from '@amd/shared/schemas'
import { config } from '../config'
import { listCompanies } from '../services/analyticsQuery'
import { getTripDetails } from '../services/billing'
import {
  cachedDashboard,
  cachedHistory,
  cachedToday,
  clearDashboardCache
} from '../services/dashboardCache'
import { aggregateDashboard, resetDashboardFacts } from '../services/dashboardFacts'
import { regenerateDemoData } from '../services/demoData'
import { liftRequestTimeout } from '../http/timeout'
import { findOwnedDocumentFile } from '../services/documents'
import {
  cancelExport,
  exportFile,
  exportStatus,
  latestExport,
  queueExport
} from '../services/exportQueue'
import { objectStore } from '../services/storage'
import { searchTrips } from '../services/govtTrips'
import { latestBills, latestTrips } from '../services/govtActivity'
import { createCharge, getChargesView, updateCharge } from '../services/charges'
import { getPricingView, updatePricingRate } from '../services/pricingRates'
import { cancelTrip } from '../services/reviews'
import { getSettings, updateSettings } from '../services/settings'
import { getReferenceData } from '../services/trips'
import { fail, idParam, send, type AppEnv } from '../http/context'
import { sendFile } from '../http/files'
import { download, exportId } from '../http/exports'
import { requireKind, requirePermission, requireUser } from '../http/middleware'
import { body, doc, query } from '../http/validate'
import { sendTrip } from './reports'
import { rateLimit } from '../http/rateLimit'
import { checkpointView, tripIdByNumber, tripIdByToken } from '../services/checkpoint'

const G = 'Government'

export const govtRoutes = new Hono<AppEnv>()
  .use(requireUser(), requireKind('govt'))
  .get('/reference', doc(G, 'Cities and states for the filters'), async (c) =>
    send(c, { ok: true, data: await getReferenceData() })
  )
  .get(
    '/companies',
    doc(G, 'Transport companies, for the company filter'),
    requirePermission('govt.dashboard', 'govt.exports'),
    async (c) => send(c, { ok: true, data: await listCompanies() })
  )
  // The filters and view are nested objects, so they come as a JSON body
  .post(
    '/dashboard',
    doc(G, 'The dashboard for filters and a view'),
    requirePermission('govt.dashboard'),
    body(dashboardRequestSchema, 'missing_fields'),
    async (c) => {
      const { filters, view } = c.req.valid('json')
      return send(c, { ok: true, data: await cachedDashboard(filters, view) })
    }
  )
  // The dashboard in two parts the portal adds together: whole past days from the nightly
  // aggregates, and today live (services/dashboardFacts.ts)
  .post(
    '/dashboard/history',
    doc(G, 'The dashboard up to yesterday, from the nightly aggregates'),
    requirePermission('govt.dashboard'),
    body(dashboardRequestSchema, 'missing_fields'),
    async (c) => {
      const { filters, view } = c.req.valid('json')
      return send(c, { ok: true, data: await cachedHistory(filters, view) })
    }
  )
  .post(
    '/dashboard/today',
    doc(G, "The dashboard's today: live figures and the present"),
    requirePermission('govt.dashboard'),
    body(dashboardRequestSchema, 'missing_fields'),
    async (c) => {
      const { filters, view } = c.req.valid('json')
      return send(c, { ok: true, data: await cachedToday(filters, view) })
    }
  )
  .get(
    '/search',
    doc(G, 'Search every company’s trips (paged, capped at 1,000)'),
    requirePermission('govt.search'),
    query(govtSearchQuerySchema),
    async (c) => send(c, await searchTrips(c.req.valid('query')))
  )
  // The Activity section: what's being booked and billed, without revenue figures
  .get(
    '/activity/trips',
    doc(G, 'The latest trips booked across every company (paged, capped at 1,000)'),
    requirePermission('govt.activity'),
    query(activityQuerySchema),
    async (c) => send(c, { ok: true, data: await latestTrips(c.req.valid('query')) })
  )
  .get(
    '/activity/bills',
    doc(G, 'The latest bills issued across every company (paged, capped at 1,000)'),
    requirePermission('govt.activity'),
    query(activityQuerySchema),
    async (c) => send(c, { ok: true, data: await latestBills(c.req.valid('query')) })
  )
  // Opened from the search, the dashboard's latest bills, the Activity section and Reports
  .get(
    '/trips/:id',
    doc(G, 'Any trip, read-only'),
    requirePermission('govt.search', 'govt.dashboard', 'govt.activity', 'govt.reports.review'),
    async (c) => {
      const id = idParam(c)
      return id === null ? fail(c, 'manifest_not_found') : send(c, await getTripDetails(null, id))
    }
  )
  .get(
    '/documents/:id/file',
    doc(G, 'A trip attachment’s file'),
    requirePermission('govt.search', 'govt.dashboard', 'govt.activity', 'govt.reports.review'),
    async (c) => {
      const id = idParam(c)
      return await sendFile(c, id === null ? undefined : await findOwnedDocumentFile(null, id))
    }
  )
  // A checkpoint officer opens a manifest online, from its QR code or its number
  // (services/checkpoint.ts); rate-limited like the public verify page
  .get(
    '/checkpoint/token/:token',
    doc(G, 'A manifest online, by its QR code'),
    requirePermission('govt.checkpoint'),
    rateLimit('checkpoint', () => config.verifyRateLimit, 60 * 1000),
    async (c) =>
      send(c, await checkpointView(await tripIdByToken(c.req.param('token')), c.get('user')!.id))
  )
  .get(
    '/checkpoint/number/:number',
    doc(G, 'A manifest online, by its MNF-, PSG- or MSR- number'),
    requirePermission('govt.checkpoint'),
    rateLimit('checkpoint', () => config.verifyRateLimit, 60 * 1000),
    async (c) =>
      send(c, await checkpointView(await tripIdByNumber(c.req.param('number')), c.get('user')!.id))
  )
  // A supervisor cancels a trip whose bill isn't paid yet (services/reviews.ts)
  .post(
    '/trips/:id/cancel',
    doc(G, 'Cancel a trip whose bill isn’t paid yet'),
    requirePermission('govt.reports.review'),
    body(cancelTripSchema),
    async (c) => {
      const id = idParam(c)
      if (id === null) return fail(c, 'manifest_not_found')
      return sendTrip(c, await cancelTrip(c.get('user')!.id, id, c.req.valid('json')))
    }
  )
  // The validity margin and average speeds
  .get(
    '/settings',
    doc(G, 'Validity margins and average speeds'),
    requirePermission('govt.settings'),
    async (c) => send(c, { ok: true, data: await getSettings() })
  )
  .put(
    '/settings',
    doc(G, 'Change the settings'),
    requirePermission('govt.settings'),
    body(settingsSchema),
    async (c) => send(c, await updateSettings(c.req.valid('json')))
  )
  // Taxes and fees: each change is logged under the signed-in admin
  .get('/charges', doc(G, 'Taxes and fees'), requirePermission('govt.charges'), async (c) =>
    send(c, { ok: true, data: await getChargesView() })
  )
  .post(
    '/charges',
    doc(G, 'Add a tax or fee'),
    requirePermission('govt.charges'),
    body(chargeSchema),
    async (c) => send(c, await createCharge(c.get('user')!.id, c.req.valid('json')))
  )
  .put(
    '/charges/:id',
    doc(G, 'Change a tax or fee'),
    requirePermission('govt.charges'),
    body(chargeSchema),
    async (c) => {
      const id = idParam(c)
      if (id === null) return fail(c, 'charge_not_found')
      return send(c, await updateCharge(c.get('user')!.id, id, c.req.valid('json')))
    }
  )
  // The pricing rates (per km per ton, liter or seat): each change is logged under the admin
  .get('/pricing', doc(G, 'Pricing rates'), requirePermission('govt.charges'), async (c) =>
    send(c, { ok: true, data: await getPricingView() })
  )
  .put(
    '/pricing/:code',
    doc(G, 'Change a pricing rate'),
    requirePermission('govt.charges'),
    body(pricingRateSchema),
    async (c) =>
      send(c, await updatePricingRate(c.get('user')!.id, c.req.param('code'), c.req.valid('json')))
  )
  // Exports are prepared by the export worker (src/exportWorker.ts), queued in Redis: queue one,
  // follow it, then download its file (kept an hour). One at a time per account.
  .post(
    '/exports',
    doc(G, 'Queue an export of trips and bills as Excel or CSV (a file, or a ZIP of several)'),
    requirePermission('govt.exports'),
    body(exportSchema, 'missing_fields'),
    async (c) => {
      const result = await queueExport(c.get('user')!.id, c.req.valid('json'))
      return result.ok ? c.json(result, 202) : fail(c, result.error)
    }
  )
  .get(
    '/exports/current',
    doc(G, "The account's latest export, if it's still kept"),
    requirePermission('govt.exports'),
    async (c) => send(c, { ok: true, data: await latestExport(c.get('user')!.id) })
  )
  .get(
    '/exports/:id',
    doc(G, "An export's progress: queued (and how many are ahead), being prepared, done or failed"),
    requirePermission('govt.exports'),
    async (c) => {
      const id = exportId(c.req.param('id'))
      if (!id) return fail(c, 'export_not_found')
      const result = await exportStatus(c.get('user')!.id, id)
      return result.ok ? send(c, result) : fail(c, result.error)
    }
  )
  .get(
    '/exports/:id/file',
    doc(G, "A finished export's file, with the rows written per dataset"),
    requirePermission('govt.exports'),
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
    '/exports/:id',
    doc(G, 'Cancel an export that is queued or being prepared'),
    requirePermission('govt.exports'),
    async (c) => {
      const id = exportId(c.req.param('id'))
      if (!id) return fail(c, 'export_not_found')
      const result = await cancelExport(c.get('user')!.id, id)
      return result.ok ? send(c, result) : fail(c, result.error)
    }
  )
  // Demo only, from the dashboard's menu
  .post(
    '/demo/regenerate',
    doc(G, 'Demo only: regenerate the demo data'),
    requirePermission('govt.dashboard'),
    async (c) => {
      if (!config.demoMode) return fail(c, 'forbidden')
      liftRequestTimeout(c)
      await regenerateDemoData()
      // Every day's figures changed: the aggregates are computed again, and the cache dropped
      await resetDashboardFacts()
      await aggregateDashboard()
      await clearDashboardCache()
      return send(c, { ok: true, data: null })
    }
  )
