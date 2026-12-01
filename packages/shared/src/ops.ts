// The platform operators' side (ops.masarat.com): what Masarat itself sees and sets, apart from
// the government. Its two accounts are the platform admin and the developer (OPS_ROLE_KEYS).
import type { ChargeField, ChargeRecord } from './tax'

// The manifest fee (رسوم المنفيست): Masarat's own fee, a fixed amount on every bill, one value per
// kind of trip (null: not charged on that kind). Only the platform admin changes it; every bill
// generated afterwards carries the new amount, and bills already issued keep theirs.
export interface ManifestFeeInput {
  cargoValue: number | null
  passengerValue: number | null
}

// A logged change to the manifest fee: by the platform admin, or by a government admin before
// the fee became the platform's
export interface ManifestFeeChange {
  field: ChargeField
  oldValue: string | null
  newValue: string | null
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
