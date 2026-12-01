// The manifest fee (رسوم المنفيست), Masarat's own fee, as the platform admin sees and sets it
// (ops.masarat.com, `ops.fee`). It's the built-in charge `manifest_fee`: a fixed amount per kind
// of trip. The government sees it on every bill and in Taxes and fees, read-only
// (services/charges.ts refuses its changes with `charge_locked`).
//
// A change applies at once to every bill generated from then on (drafts are repriced when their
// bill is generated); bills already issued keep the line they were issued with (manifest_charges).
// Each changed value is logged in charge_changes under the platform admin, like the government's
// changes to the other charges.
import { desc, eq } from 'drizzle-orm'
import { chargeChanges, charges, getDb, users } from '../db'
import type { FleetResult } from '@masarat/shared/fleet'
import type { ManifestFeeInput, ManifestFeeView } from '@masarat/shared/ops'
import { MANIFEST_FEE_CODE, isChargeValue } from '@masarat/shared/tax'
import { toChargeRecord } from './charges'
import type { Tx } from './companies'

type Db = ReturnType<typeof getDb> | Tx

const HISTORY_LIMIT = 50

export async function getManifestFee(db: Db = getDb()): Promise<ManifestFeeView> {
  const [fee] = await db.select().from(charges).where(eq(charges.code, MANIFEST_FEE_CODE)).limit(1)
  const history = await db
    .select({
      field: chargeChanges.field,
      oldValue: chargeChanges.oldValue,
      newValue: chargeChanges.newValue,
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

const FIELDS = ['cargoValue', 'passengerValue'] as const

export async function updateManifestFee(
  userId: number,
  input: ManifestFeeInput
): Promise<FleetResult<ManifestFeeView>> {
  const result = await getDb().transaction(async (tx): Promise<FleetResult<null>> => {
    // Locked so two changes log their old values in order
    const [current] = await tx
      .select()
      .from(charges)
      .where(eq(charges.code, MANIFEST_FEE_CODE))
      .for('update')
    if (!current) return { ok: false, error: 'charge_not_found' }
    for (const value of [input.cargoValue, input.passengerValue]) {
      if (value !== null && !isChargeValue(current.kind, value))
        return { ok: false, error: 'invalid_fee' }
    }
    // A fee charged on no kind of trip would never be billed: switch it off instead (not offered)
    if (input.cargoValue === null && input.passengerValue === null)
      return { ok: false, error: 'invalid_charge' }
    const changed = FIELDS.filter((field) => input[field] !== current[field])
    if (changed.length === 0) return { ok: true, data: null }
    await tx
      .update(charges)
      .set({ cargoValue: input.cargoValue, passengerValue: input.passengerValue })
      .where(eq(charges.id, current.id))
    const changedAt = new Date()
    await tx.insert(chargeChanges).values(
      changed.map((field) => ({
        chargeId: current.id,
        field,
        oldValue: current[field] === null ? null : String(current[field]),
        newValue: input[field] === null ? null : String(input[field]),
        changedBy: userId,
        changedAt
      }))
    )
    return { ok: true, data: null }
  })
  return result.ok ? { ok: true, data: await getManifestFee() } : result
}
