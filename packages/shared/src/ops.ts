// The platform operators' side (ops.amd.gov.sd): what AMD itself sees and sets, apart from
// the government. Its two accounts are the platform admin and the developer (OPS_ROLE_KEYS).
import type { ManifestStatus } from './fleet'
import type { UserKind } from './permissions'
import type { ChargeField, ChargeKind, ChargeRecord } from './tax'

// The manifest fee (رسوم المنفيست): AMD's own fee on every bill, either a percentage of the trip
// cost (in basis points, like the government's percentages) or a fixed amount in SDG, chosen for
// the fee as a whole, with one value per kind of trip (null: not charged on that kind). Only the
// platform admin changes it; every bill generated afterwards carries the new line, and bills
// already issued keep theirs.
export interface ManifestFeeInput {
  kind: ChargeKind
  cargoValue: number | null
  passengerValue: number | null
}

// A logged change to the manifest fee: by the platform admin, or by a government admin before
// the fee became the platform's
export interface ManifestFeeChange {
  field: ChargeField
  oldValue: string | null
  newValue: string | null
  // The kinds the old and new values were in (a value field only; null for a null value)
  oldValueKind: ChargeKind | null
  newValueKind: ChargeKind | null
  changedBy: string
  // Who made it: the platform's operators or the government
  changedByKind: 'govt' | 'ops' | 'company'
  changedAt: number
}

export interface ManifestFeeView {
  fee: ChargeRecord
  // Newest first
  history: ManifestFeeChange[]
}

// --- The platform admin's figures (GET /ops/overview, /ops/trips) -------------------------------

// Today, this month, or the year to date (Sudan time, up to now)
export const OPS_PERIODS = ['today', 'month', 'ytd'] as const
export type OpsPeriod = (typeof OPS_PERIODS)[number]
export const isOpsPeriod = (value: unknown): value is OpsPeriod =>
  OPS_PERIODS.includes(value as OpsPeriod)

// The days a period covers, both included (YYYY-MM-DD)
export interface OpsRange {
  period: OpsPeriod
  from: string
  to: string
}

export interface OpsOverview {
  range: OpsRange
  // Everything paid through the system in the period (taxes and fees), by the day it was paid
  revenue: { amount: number; bills: number }
  // AMD's own cut: the manifest fee lines of those bills
  platformFee: { amount: number; bills: number }
  // The government's taxes and fees of those bills, by charge, largest first
  govtFees: { code: string; name: string; nameAr: string; amount: number }[]
  // AMD's cut per month of this year (what to ask MOF to transfer), oldest first
  monthly: { month: string; amount: number; bills: number }[]
  // Bills issued in the period, and how many of them are paid by now
  bills: { issued: number; paid: number; issuedAmount: number; paidAmount: number }
  // New transport companies and vehicles registered in the period
  growth: { companies: number; vehicles: number }
  // The revenue summary is being rebuilt after bulk changes: the revenue may be incomplete
  stale: boolean
  // The nightly aggregates are more than a night behind: the bills before today are as stored
  // (possibly incomplete) rather than computed live
  historyBehind: boolean
}

export const OPS_TRIP_LEVELS = ['city', 'state'] as const
export type OpsTripLevel = (typeof OPS_TRIP_LEVELS)[number]

// Trips booked in the period from one place to another (cities or states, by id), by status
export interface OpsTripRow {
  originId: number
  destinationId: number
  total: number
  byStatus: Partial<Record<ManifestStatus, number>>
}

export interface OpsTrips {
  range: OpsRange
  level: OpsTripLevel
  total: number
  // Largest first
  rows: OpsTripRow[]
  // Each place's trips leaving it and arriving at it
  places: { id: number; outgoing: number; incoming: number }[]
  // As OpsOverview's: the trips before today may be incomplete
  historyBehind: boolean
}

// The places the trips' table and map name and draw
export interface OpsReference {
  states: { id: number; name: string; nameAr: string }[]
  cities: { id: number; name: string; nameAr: string; stateId: number; lat: number; lng: number }[]
}

// --- The developer's status page (GET /ops/system) ----------------------------------------------

// A setting a process runs with, as the page shows it (services/configSummary.ts): connection
// settings say where they point, never a user, password or key
export interface ConfigSetting {
  name: string
  value: string
}

// One process's settings: this API copy, or an export worker
export interface ProcessConfig {
  instance: string
  role: 'api' | 'exports'
  // When it said so (a worker writes its own every few minutes)
  at: number
  settings: ConfigSetting[]
}

export interface OpsSystem {
  checkedAt: number
  // Signed-in sessions now (active in the last 2 hours), by account kind; null: couldn't be read
  sessions: Record<UserKind, number> | null
  // The ops accounts signed in now; null: couldn't be read
  opsOnline: { username: string; fullName: string; role: string }[] | null
  // This API instance's readiness checks (postgres, redis, storage…)
  health: Record<string, 'ok' | 'failed' | 'stopping'>
  database: {
    sizeBytes: number | null
    // Connections to this database by state (active, idle, …)
    connections: { state: string; count: number }[]
    // How far the replica is behind (0 when it has replayed everything it received)
    replica: { configured: boolean; lagSeconds: number | null }
  }
  redis: { usedMemoryBytes: number | null }
  exportQueue: { queued: number | null; running: number | null }
  // Each background job's last run, null when none is recorded
  jobs: { name: string; run: { ok: boolean; at: number; ms: number } | null }[]
  // The last day the dashboard's nightly aggregates cover, and whether the revenue summary is
  // being rebuilt (null: couldn't be read)
  aggregatedThrough: string | null
  summaryStale: boolean | null
  // The settings of the API copy that answered, and of the export workers seen in the last hour
  // (null: couldn't be read). Read-only: they change with a deploy.
  config: { api: ProcessConfig; workers: ProcessConfig[] | null }
}

// --- The revenue statement (POST /ops/statements) ------------------------------------------------

// What the Excel file says, in Arabic: the portal sends them from its translations
export const STATEMENT_LABEL_KEYS = [
  'title',
  'sheetSummary',
  'sheetDays',
  'sheetBills',
  'month',
  'generatedAt',
  'totalDue',
  'bills',
  'amount',
  'cargo',
  'passenger',
  'total',
  'day',
  'paidAt',
  'billId',
  'receiptNo',
  'trip',
  'kind',
  'company',
  'note'
] as const
export type StatementLabelKey = (typeof STATEMENT_LABEL_KEYS)[number]

// A month of AMD's manifest fees, for settling with the Ministry of Finance: the bills paid that
// month (by the day E-Sali reported them paid), as an Excel workbook built by the export worker
export interface RevenueStatementInput {
  // YYYY-MM, a month that has started
  month: string
  // A sheet with every bill, so the ministry can check it line by line
  includeBills: boolean
  labels: Record<StatementLabelKey, string>
}

export const isStatementMonth = (value: unknown, now = new Date()): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return value >= '2020-01' && value <= current
}
