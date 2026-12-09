// The manifest fee (رسوم المنفيست), AMD's own fee, as the platform admin sees and sets it
// (ops.amd.gov.sd, `ops.fee`). It's the built-in charge `manifest_fee`: a percentage of the trip
// cost or a fixed amount (one kind for the fee as a whole), with a value per kind of trip. The
// government sees it on every bill and in Taxes and fees, read-only
// (services/charges.ts refuses its changes with `charge_locked`).
//
// A change applies at once to every bill generated from then on (drafts are repriced when their
// bill is generated); bills already issued keep the line they were issued with (manifest_charges).
// Each changed value is logged in charge_changes under the platform admin, like the government's
// changes to the other charges, with the kinds its values were in (old_value_kind,
// new_value_kind): a change of kind logs the kind and both values, since every value changes
// meaning with it.
//
// The fee is always on for the platform admin: saving it switches it back on if the government had
// switched it off before the fee became the platform's (logged as a change of `active`).
import { desc, eq } from 'drizzle-orm'
import { chargeChanges, charges, getDb, users } from '../db'
import type { FleetResult } from '@amd/shared/fleet'
import type { ManifestFeeInput, ManifestFeeView } from '@amd/shared/ops'
import { MANIFEST_FEE_CODE, isChargeValue, type ChargeKind } from '@amd/shared/tax'
import { toChargeRecord } from './charges'
import type { Tx } from './companies'

type Db = ReturnType<typeof getDb> | Tx

const HISTORY_LIMIT = 50

// The fee and its history from one snapshot, so the values and the log agree
export async function manifestFeeView(): Promise<FleetResult<ManifestFeeView>> {
  const view = await getDb().transaction((tx) => getManifestFee(tx), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only'
  })
  // The built-in charge is seeded by the migrations; without it there's no fee to show
  return view ? { ok: true, data: view } : { ok: false, error: 'charge_not_found' }
}

export async function getManifestFee(db: Db = getDb()): Promise<ManifestFeeView | null> {
  const [fee] = await db.select().from(charges).where(eq(charges.code, MANIFEST_FEE_CODE)).limit(1)
  if (!fee) return null
  const history = await db
    .select({
      field: chargeChanges.field,
      oldValue: chargeChanges.oldValue,
      newValue: chargeChanges.newValue,
      oldValueKind: chargeChanges.oldValueKind,
      newValueKind: chargeChanges.newValueKind,
      changedBy: users.fullName,
      changedByKind: users.kind,
      changedAt: chargeChanges.changedAt
    })
    .from(chargeChanges)
    .innerJoin(users, eq(chargeChanges.changedBy, users.id))
    .where(eq(chargeChanges.chargeId, fee.id))
    .orderBy(desc(chargeChanges.changedAt), desc(chargeChanges.id))
    .limit(HISTORY_LIMIT)
  return {
    fee: toChargeRecord(fee),
    history: history.map((change) => ({ ...change, changedAt: change.changedAt.getTime() }))
  }
}

const FIELDS = ['kind', 'cargoValue', 'passengerValue', 'active'] as const
const VALUE_FIELDS: readonly string[] = ['cargoValue', 'passengerValue']

export async function updateManifestFee(
  userId: number,
  input: ManifestFeeInput
): Promise<FleetResult<ManifestFeeView>> {
  // The answer is read inside the transaction, with the row still locked: it shows this change,
  // and if reading it fails, the change is rolled back too (a retry can't apply it twice)
  return getDb().transaction(async (tx): Promise<FleetResult<ManifestFeeView>> => {
    // Locked so two changes log their old values in order
    const [current] = await tx
      .select()
      .from(charges)
      .where(eq(charges.code, MANIFEST_FEE_CODE))
      .for('update')
    if (!current) return { ok: false, error: 'charge_not_found' }
    for (const value of [input.cargoValue, input.passengerValue]) {
      if (value !== null && !isChargeValue(input.kind, value))
        return { ok: false, error: 'invalid_fee' }
    }
    // A fee charged on no kind of trip would never be billed: switch it off instead (not offered)
    if (input.cargoValue === null && input.passengerValue === null)
      return { ok: false, error: 'invalid_charge' }
    const next = {
      kind: input.kind,
      cargoValue: input.cargoValue,
      passengerValue: input.passengerValue,
      active: true
    }
    const kindChanged = next.kind !== current.kind
    // With the kind, every value changes meaning (2 is 2 SDG or 0.02%), so both are logged
    const changed = FIELDS.filter(
      (field) => next[field] !== current[field] || (kindChanged && VALUE_FIELDS.includes(field))
    )
    if (changed.length === 0) return { ok: true, data: (await getManifestFee(tx))! }
    await tx.update(charges).set(next).where(eq(charges.id, current.id))
    const changedAt = new Date()
    await tx.insert(chargeChanges).values(
      changed.map((field) => {
        const isValue = VALUE_FIELDS.includes(field)
        const before = current[field]
        const after = next[field]
        return {
          chargeId: current.id,
          field,
          oldValue: before === null ? null : String(before),
          newValue: after === null ? null : String(after),
          oldValueKind: isValue && before !== null ? (current.kind as ChargeKind) : null,
          newValueKind: isValue && after !== null ? next.kind : null,
          changedBy: userId,
          changedAt
        }
      })
    )
    return { ok: true, data: (await getManifestFee(tx))! }
  })
}
