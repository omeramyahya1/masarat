// Replaces apps/api/src/services/exportQueue.ts: the same queue, in memory, since the desktop is
// one process and builds its exports itself (the real services/exportWorker.ts, run on a timer by
// src/main/startup.ts). Same rules: one export per account at a time, at most `limit` prepared at
// once, first come first served, a cancelled export's result thrown away, files kept an hour.
import { randomBytes } from 'crypto'
import { and, count, eq, inArray, isNull } from 'drizzle-orm'
import {
  EXPORT_FILE_TTL_MS,
  type ExportInput,
  type ExportJob,
  type ExportJobStatus,
  type ExportJobType,
  type ExportRows
} from '@masarat/shared/exports'
import type { RevenueStatementInput } from '@masarat/shared/ops'
import { getDb, roles, users } from '../../../../api/src/db'

const DAY_MS = 24 * 60 * 60 * 1000

// Kept for the callers that name keys (none do on the desktop)
export const exportKeys = {
  job: (id: string): string => `exports:job:${id}`,
  queue: 'exports:queue',
  running: 'exports:running',
  active: (userId: number): string => `exports:active:${userId}`,
  last: (userId: number): string => `exports:last:${userId}`,
  cancel: (id: string): string => `exports:cancel:${id}`
}

export interface StoredExportJob extends Omit<ExportJob, 'ahead'> {
  ownerId: number
  type?: ExportJobType
  input: ExportInput | RevenueStatementInput
  fileKey: string | null
}

export const exportObjectKey = (id: string, fileName: string): string => `exports/${id}/${fileName}`

const TERMINAL: readonly ExportJobStatus[] = ['done', 'failed', 'cancelled']

const jobs = new Map<string, { job: StoredExportJob; expiresAt: number }>()
const queue: string[] = []
// Being prepared: id → lease expiry
const running = new Map<string, number>()
const active = new Map<number, string>()
const last = new Map<number, string>()
const cancelled = new Set<string>()

function readJob(id: string): StoredExportJob | null {
  const entry = jobs.get(id)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    jobs.delete(id)
    return null
  }
  return entry.job
}

function writeJob(job: StoredExportJob, ttlMs: number): void {
  jobs.set(job.id, { job, expiresAt: Date.now() + ttlMs })
}

function releaseActive(job: StoredExportJob): void {
  if (active.get(job.ownerId) === job.id) active.delete(job.ownerId)
}

function publicView(job: StoredExportJob): ExportJob {
  const position = job.status === 'queued' ? queue.indexOf(job.id) : -1
  const { id, status, createdAt, startedAt, finishedAt, error, rows, fileName } = job
  return {
    id,
    status,
    ahead: position >= 0 ? position : null,
    createdAt,
    startedAt,
    finishedAt,
    error,
    rows,
    fileName
  }
}

// ---- The API's side ----

export type QueueResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: 'export_in_progress' | 'export_not_found' | 'export_not_ready' }

export const queueExport = (
  ownerId: number,
  input: ExportInput,
  now = Date.now()
): Promise<QueueResult<ExportJob>> => admit(ownerId, 'data', input, now)

export const queueStatement = (
  ownerId: number,
  input: RevenueStatementInput,
  now = Date.now()
): Promise<QueueResult<ExportJob>> => admit(ownerId, 'revenue_statement', input, now)

async function admit(
  ownerId: number,
  type: ExportJobType,
  input: ExportInput | RevenueStatementInput,
  now: number
): Promise<QueueResult<ExportJob>> {
  const current = active.get(ownerId)
  const currentJob = current ? readJob(current) : null
  if (currentJob && !TERMINAL.includes(currentJob.status)) {
    return { ok: false, error: 'export_in_progress' }
  }
  const id = randomBytes(12).toString('hex')
  const job: StoredExportJob = {
    id,
    ownerId,
    type,
    input,
    status: 'queued',
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    error: null,
    rows: null,
    fileName: null,
    fileKey: null
  }
  writeJob(job, DAY_MS)
  active.set(ownerId, id)
  last.set(ownerId, id)
  queue.push(id)
  return { ok: true, data: publicView(job) }
}

function ownJob(ownerId: number, id: string): StoredExportJob | null {
  const job = readJob(id)
  return job && job.ownerId === ownerId ? job : null
}

export async function exportStatus(ownerId: number, id: string): Promise<QueueResult<ExportJob>> {
  const job = ownJob(ownerId, id)
  return job ? { ok: true, data: publicView(job) } : { ok: false, error: 'export_not_found' }
}

export async function latestExport(ownerId: number): Promise<ExportJob | null> {
  const id = last.get(ownerId)
  const job = id ? ownJob(ownerId, id) : null
  return job ? publicView(job) : null
}

export async function cancelExport(ownerId: number, id: string): Promise<QueueResult<ExportJob>> {
  const job = ownJob(ownerId, id)
  if (!job) return { ok: false, error: 'export_not_found' }
  if (TERMINAL.includes(job.status)) return { ok: true, data: publicView(job) }
  const position = queue.indexOf(id)
  if (position >= 0) queue.splice(position, 1)
  else cancelled.add(id)
  const ended: StoredExportJob = { ...job, status: 'cancelled', finishedAt: Date.now() }
  writeJob(ended, EXPORT_FILE_TTL_MS)
  releaseActive(ended)
  return { ok: true, data: publicView(ended) }
}

export async function exportFile(
  ownerId: number,
  id: string
): Promise<QueueResult<{ key: string; name: string; rows: ExportRows }>> {
  const job = ownJob(ownerId, id)
  if (!job) return { ok: false, error: 'export_not_found' }
  if (job.status !== 'done' || !job.fileKey || !job.fileName) {
    return { ok: false, error: 'export_not_ready' }
  }
  return { ok: true, data: { key: job.fileKey, name: job.fileName, rows: job.rows ?? {} } }
}

// ---- The worker's side ----

export const EXPORTING_ROLES = ['govt_admin', 'ops_admin'] as const

export async function exportConcurrency(override: number | null): Promise<number> {
  if (override !== null) return override
  const [row] = await getDb()
    .select({ n: count() })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(
      and(
        isNull(roles.companyId),
        isNull(users.disabledAt),
        inArray(roles.key, [...EXPORTING_ROLES])
      )
    )
  return Math.max(1, row?.n ?? 0)
}

export async function queueSizes(): Promise<{ queued: number; running: number }> {
  return { queued: queue.length, running: running.size }
}

export async function claimExport(
  limit: number,
  leaseMs: number,
  now = Date.now()
): Promise<{ job: StoredExportJob | null; expired: string[] }> {
  const expired: string[] = []
  for (const [id, until] of running) {
    if (until <= now) {
      running.delete(id)
      expired.push(id)
    }
  }
  for (const lost of expired) {
    const job = readJob(lost)
    if (job && !TERMINAL.includes(job.status)) await finishExport(job, { error: 'export_failed' })
  }
  if (running.size >= limit) return { job: null, expired }
  const id = queue.shift()
  if (!id) return { job: null, expired }
  running.set(id, now + leaseMs)
  const job = readJob(id)
  if (!job || job.status !== 'queued') {
    running.delete(id)
    return { job: null, expired }
  }
  const started: StoredExportJob = { ...job, status: 'running', startedAt: now }
  writeJob(started, DAY_MS)
  return { job: started, expired }
}

export async function renewLease(id: string, leaseMs: number, now = Date.now()): Promise<boolean> {
  if (!running.has(id)) return false
  running.set(id, now + leaseMs)
  return true
}

export async function isCancelled(id: string): Promise<boolean> {
  return cancelled.has(id)
}

export async function finishExport(
  job: StoredExportJob,
  outcome:
    | { file: { key: string; name: string }; rows: ExportRows }
    | { error: NonNullable<ExportJob['error']>; rows?: ExportRows }
): Promise<boolean> {
  const ended: StoredExportJob =
    'file' in outcome
      ? {
          ...job,
          status: 'done',
          finishedAt: Date.now(),
          rows: outcome.rows,
          fileName: outcome.file.name,
          fileKey: outcome.file.key
        }
      : {
          ...job,
          status: 'failed',
          finishedAt: Date.now(),
          error: outcome.error,
          rows: outcome.rows ?? null
        }
  running.delete(job.id)
  const stored = readJob(job.id)
  if (!stored || (stored.status !== 'running' && stored.status !== 'queued')) return false
  writeJob(ended, EXPORT_FILE_TTL_MS)
  releaseActive(ended)
  return true
}

export async function dropCancelled(job: StoredExportJob): Promise<void> {
  running.delete(job.id)
  cancelled.delete(job.id)
}
