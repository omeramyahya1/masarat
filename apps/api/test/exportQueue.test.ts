// The export queue (services/exportQueue.ts) and the worker's side (services/exportWorker.ts): the
// API queues, the worker prepares at most one export per active account that may export at a time,
// one export per account, only its account sees it, cancelling, a dead worker's lease, and the
// expired files' sweep. Only the government admin exports through the API, so the other accounts
// here queue through the service, which keys everything on the account (the owner)
import { beforeAll, describe, expect, test } from 'bun:test'
import { config } from '../src/config'
import {
  cancelExport,
  claimExport,
  exportConcurrency,
  exportFile,
  exportKeys,
  exportStatus,
  finishExport,
  latestExport,
  queueExport
} from '../src/services/exportQueue'
import {
  drainExports,
  EXPORT_LEASE_MS,
  runExport,
  startQueuedExports,
  sweepExportFiles
} from '../src/services/exportWorker'
import { getRedis } from '../src/services/redis'
import { objectStore } from '../src/services/storage'
import type { ExportJob } from '@masarat/shared/exports'
import { createUser, resetData, signedIn, type Browser } from './helpers'

const INPUT = {
  filters: { range: { preset: '30d' } },
  dateBasis: 'trip',
  status: 'all',
  datasets: ['trips'],
  formats: ['csv'],
  labels: { columns: {}, sheets: {}, values: {} }
}

let admin: Browser
// Accounts that queue through the service (see above)
let others: number[]
let agent: Browser

beforeAll(async () => {
  await resetData()
  await getRedis().send('FLUSHDB', [])
  admin = (await signedIn('exp.admin', 'govt_admin')).b
  const signedAgent = await signedIn('exp.agent', 'govt_agent')
  agent = signedAgent.b
  others = [
    signedAgent.id,
    (await createUser('exp.supervisor', 'govt_supervisor')).id,
    (await createUser('exp.agent2', 'govt_agent')).id
  ]
}, 60_000)

describe('queueing and following an export', () => {
  test('queued, prepared by the worker, then downloaded; the latest is kept for the dialog', async () => {
    const queued = await admin.call('POST', '/govt/exports', INPUT)
    expect(queued.status).toBe(202)
    expect(queued.body.data).toMatchObject({ status: 'queued', ahead: 0, fileName: null })
    const id = queued.body.data.id
    expect((await admin.call('GET', '/govt/exports/current')).body.data.id).toBe(id)

    await drainExports()
    const done = (await admin.call('GET', `/govt/exports/${id}`)).body.data
    expect(done.status).toBe('done')
    expect(done.fileName).toMatch(/^masarat-trips-.*\.csv$/)
    expect(done.startedAt).toBeGreaterThanOrEqual(done.createdAt)

    const file = await admin.call('GET', `/govt/exports/${id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toContain('text/csv')
    expect(JSON.parse(file.headers.get('x-export-rows') ?? '{}')).toEqual({ trips: 0 })
  })

  test('two exports started at once for one account: one is queued, the other refused', async () => {
    const ownerId = (await signedIn('exp.race', 'govt_agent')).id
    const results = await Promise.all(
      Array.from({ length: 5 }, () => queueExport(ownerId, INPUT as never))
    )
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok && r.error === 'export_in_progress')).toHaveLength(4)
    expect(await getRedis().send('LLEN', [exportKeys.queue])).toBe(1)
    await drainExports()
  })

  test('one export at a time per account', async () => {
    const first = await admin.call('POST', '/govt/exports', INPUT)
    expect(first.status).toBe(202)
    const second = await admin.call('POST', '/govt/exports', INPUT)
    expect(second.status).toBe(409)
    expect(second.body.error).toBe('export_in_progress')
    // Not ready yet
    expect((await admin.call('GET', `/govt/exports/${first.body.data.id}/file`)).body.error).toBe(
      'export_not_ready'
    )
    await drainExports()
    expect((await admin.call('POST', '/govt/exports', INPUT)).status).toBe(202)
    await drainExports()
  })

  test("only its account sees, downloads or cancels an export; others can't export", async () => {
    const queued = await admin.call('POST', '/govt/exports', INPUT)
    const id = queued.body.data.id
    const other = others[0]!
    expect(await exportStatus(other, id)).toEqual({ ok: false, error: 'export_not_found' })
    expect(await exportFile(other, id)).toEqual({ ok: false, error: 'export_not_found' })
    expect(await cancelExport(other, id)).toEqual({ ok: false, error: 'export_not_found' })
    expect(await latestExport(other)).toBeNull()
    expect((await admin.call('GET', '/govt/exports/not-an-id')).status).toBe(404)
    // The agent and companies have no exports
    const owner = (await signedIn('exp.owner', 'company_admin')).b
    for (const b of [agent, owner]) {
      expect((await b.call('POST', '/govt/exports', INPUT)).status).toBe(403)
      expect((await b.call('GET', `/govt/exports/${id}`)).status).toBe(403)
    }
    await drainExports()
  })
})

describe('how many at once', () => {
  test('one per active account that may export; EXPORT_CONCURRENCY replaces it', async () => {
    // The government admin; supervisors and agents don't count
    expect(await exportConcurrency(null)).toBe(1)
    expect(await exportConcurrency(7)).toBe(7)
  })

  test('past the limit, exports wait in line, first come first served', async () => {
    const before = config.exportConcurrency
    config.exportConcurrency = 2
    try {
      const ids: string[] = [(await admin.call('POST', '/govt/exports', INPUT)).body.data.id]
      for (const owner of others) {
        const queued = await queueExport(owner, INPUT as never)
        if (!queued.ok) throw new Error(queued.error)
        ids.push(queued.data.id)
      }
      const status = async (i: number): Promise<ExportJob> => {
        const result = await exportStatus(others[i - 1]!, ids[i]!)
        if (!result.ok) throw new Error(result.error)
        return result.data
      }
      expect((await status(3)).ahead).toBe(3)

      // Two are prepared at once (claimed: each holds its place until it's built); the others wait
      const limit = await exportConcurrency(config.exportConcurrency)
      const first = await claimExport(limit, EXPORT_LEASE_MS)
      const second = await claimExport(limit, EXPORT_LEASE_MS)
      expect([first.job?.id, second.job?.id]).toEqual([ids[0], ids[1]])
      expect((await admin.call('GET', `/govt/exports/${ids[0]}`)).body.data.status).toBe('running')
      expect(await status(2)).toMatchObject({ status: 'queued', ahead: 0 })
      expect((await status(3)).ahead).toBe(1)
      // No room until one finishes
      expect((await claimExport(limit, EXPORT_LEASE_MS)).job).toBeNull()
      expect(await startQueuedExports()).toHaveLength(0)

      await Promise.all([runExport(first.job!), runExport(second.job!)])
      await drainExports()
      expect((await admin.call('GET', `/govt/exports/${ids[0]}`)).body.data.status).toBe('done')
      for (const i of [1, 2, 3]) expect((await status(i)).status).toBe('done')
    } finally {
      config.exportConcurrency = before
    }
  })
})

describe('cancelling and failures', () => {
  test('a queued export leaves the line and is never prepared', async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    const cancelled = await admin.call('DELETE', `/govt/exports/${id}`)
    expect(cancelled.body.data.status).toBe('cancelled')
    expect(await getRedis().send('LLEN', [exportKeys.queue])).toBe(0)
    await drainExports()
    expect((await admin.call('GET', `/govt/exports/${id}`)).body.data.status).toBe('cancelled')
    // The account may export again at once
    expect((await admin.call('POST', '/govt/exports', INPUT)).status).toBe(202)
    await drainExports()
  })

  test('an export cancelled while being prepared is thrown away', async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    const { job } = await claimExport(2, EXPORT_LEASE_MS)
    expect(job?.id).toBe(id)
    await admin.call('DELETE', `/govt/exports/${id}`)
    await runExport(job!)
    expect((await admin.call('GET', `/govt/exports/${id}`)).body.data).toMatchObject({
      status: 'cancelled',
      fileName: null
    })
    expect(await objectStore.list(`exports/${id}/`)).toEqual([])
    expect(await getRedis().send('ZCARD', [exportKeys.running])).toBe(0)
  })

  test('an export cancelled while its file uploads stays cancelled', async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    const { job } = await claimExport(2, EXPORT_LEASE_MS)
    expect(job?.id).toBe(id)
    // The worker built the file and is uploading it when the user cancels
    await admin.call('DELETE', `/govt/exports/${id}`)
    expect(await finishExport(job!, { file: { key: 'k', name: 'f.csv' }, rows: {} })).toBe(false)
    expect((await admin.call('GET', `/govt/exports/${id}`)).body.data).toMatchObject({
      status: 'cancelled',
      fileName: null
    })
    expect((await admin.call('GET', `/govt/exports/${id}/file`)).body.error).toBe(
      'export_not_ready'
    )
    expect(await getRedis().send('ZCARD', [exportKeys.running])).toBe(0)
  })

  test("a worker that dies loses its export once the lease runs out: it's marked failed", async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    // Claimed by a worker that then never renews its lease
    const { job } = await claimExport(2, EXPORT_LEASE_MS)
    expect(job?.id).toBe(id)
    const later = await claimExport(2, EXPORT_LEASE_MS, Date.now() + EXPORT_LEASE_MS + 1)
    expect(later.expired).toEqual([id])
    expect((await admin.call('GET', `/govt/exports/${id}`)).body.data).toMatchObject({
      status: 'failed',
      error: 'export_failed'
    })
    // Its account isn't stuck with it
    expect((await admin.call('POST', '/govt/exports', INPUT)).status).toBe(202)
    await drainExports()
  })

  test('a worker that dies between claiming an export and starting it: the export fails', async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    // As the claim script leaves it: out of the line, among those being prepared, still "queued"
    await getRedis().send('LREM', [exportKeys.queue, '1', id])
    await getRedis().send('ZADD', [exportKeys.running, String(Date.now() - 1), id])
    const later = await claimExport(2, EXPORT_LEASE_MS)
    expect(later.expired).toEqual([id])
    expect((await admin.call('GET', `/govt/exports/${id}`)).body.data.status).toBe('failed')
    // Its account isn't stuck with it
    expect((await admin.call('POST', '/govt/exports', INPUT)).status).toBe(202)
    await drainExports()
  })

  test('the size limits fail the export with the counts', async () => {
    const { exportLimits } = await import('../src/services/exports')
    const before = exportLimits.zipBytes
    exportLimits.zipBytes = 1
    try {
      const id = (await admin.call('POST', '/govt/exports', { ...INPUT, formats: ['xlsx', 'csv'] }))
        .body.data.id
      await drainExports()
      expect((await admin.call('GET', `/govt/exports/${id}`)).body.data).toMatchObject({
        status: 'failed',
        error: 'export_too_large',
        rows: { trips: 0 }
      })
    } finally {
      exportLimits.zipBytes = before
    }
  })

  test('files older than an hour are swept from the bucket', async () => {
    const id = (await admin.call('POST', '/govt/exports', INPUT)).body.data.id
    await drainExports()
    expect(await objectStore.list(`exports/${id}/`)).toHaveLength(1)
    // A fresh file stays (the test bucket may hold older runs' files, which go)
    await sweepExportFiles(60 * 60 * 1000)
    expect(await objectStore.list(`exports/${id}/`)).toHaveLength(1)
    expect(await sweepExportFiles(60 * 60 * 1000, Date.now() + 2 * 60 * 60 * 1000)).toBeGreaterThan(
      0
    )
    expect(await objectStore.list(`exports/${id}/`)).toEqual([])
    expect((await admin.call('GET', `/govt/exports/${id}/file`)).status).toBe(404)
  })
})
