// The pricing rates as the government admin sees and sets them (Taxes and fees, `govt.charges`):
// SDG per km per `perQuantity` tons or liters for each cargo type, and SDG per km per seat for a
// passenger ticket. Trips are priced by them through services/pricing.ts: a draft when it's saved,
// and again when its bill is generated; bills already issued keep their cost (the items' snapshots
// and the ticket price stay on the trip).
//
// Each changed value is logged in pricing_changes under the admin, like the taxes and fees.
import { asc, desc, eq } from 'drizzle-orm'
import { getDb, pricingChanges, pricingRates, users } from '../db'
import type { FleetResult } from '@amd/shared/fleet'
import {
  PASSENGER_RATE_CODE,
  PRICING_CODES,
  PRICING_FIELDS,
  isPricingRateInput,
  type PricingCode,
  type PricingRateInput,
  type PricingRateRecord,
  type PricingView
} from '@amd/shared/tax'
import type { Tx } from './companies'

type Db = ReturnType<typeof getDb> | Tx

const HISTORY_LIMIT = 50

// The cargo types first, in their list's order, then the ticket
const order = (code: string): number => {
  const index = PRICING_CODES.indexOf(code as PricingCode)
  return index === -1 ? PRICING_CODES.length : index
}

const toRecord = (row: typeof pricingRates.$inferSelect): PricingRateRecord => ({
  code: row.code,
  ratePerKm: row.ratePerKm,
  unit: row.unit,
  perQuantity: row.perQuantity
})

export async function getPricingView(db: Db = getDb()): Promise<PricingView> {
  const rows = await db.select().from(pricingRates).orderBy(asc(pricingRates.id))
  const history = await db
    .select({
      code: pricingRates.code,
      field: pricingChanges.field,
      oldValue: pricingChanges.oldValue,
      newValue: pricingChanges.newValue,
      changedBy: users.fullName,
      changedAt: pricingChanges.changedAt
    })
    .from(pricingChanges)
    .innerJoin(pricingRates, eq(pricingChanges.rateId, pricingRates.id))
    .innerJoin(users, eq(pricingChanges.changedBy, users.id))
    .orderBy(desc(pricingChanges.changedAt), desc(pricingChanges.id))
    .limit(HISTORY_LIMIT)
  return {
    rates: rows.map(toRecord).sort((a, b) => order(a.code) - order(b.code)),
    history: history.map((change) => ({ ...change, changedAt: change.changedAt.getTime() }))
  }
}

export async function updatePricingRate(
  userId: number,
  code: string,
  input: PricingRateInput
): Promise<FleetResult<PricingView>> {
  if (!PRICING_CODES.includes(code as PricingCode)) return { ok: false, error: 'rate_not_found' }
  const rateCode = code as PricingCode
  if (!isPricingRateInput(rateCode, input)) return { ok: false, error: 'invalid_rate' }
  // The answer is read with the row still locked, so it shows this change
  return getDb().transaction(async (tx): Promise<FleetResult<PricingView>> => {
    // Locked so two admins' changes log their old values in order
    const [current] = await tx
      .select()
      .from(pricingRates)
      .where(eq(pricingRates.code, rateCode))
      .for('update')
    if (!current) return { ok: false, error: 'rate_not_found' }
    const next = {
      ratePerKm: input.ratePerKm,
      // A ticket is per seat, whatever was sent (checked above)
      perQuantity: rateCode === PASSENGER_RATE_CODE ? 1 : input.perQuantity
    }
    const changed = PRICING_FIELDS.filter((field) => next[field] !== current[field])
    if (changed.length > 0) {
      await tx.update(pricingRates).set(next).where(eq(pricingRates.id, current.id))
      const changedAt = new Date()
      await tx.insert(pricingChanges).values(
        changed.map((field) => ({
          rateId: current.id,
          field,
          oldValue: current[field],
          newValue: next[field],
          changedBy: userId,
          changedAt
        }))
      )
    }
    return { ok: true, data: await getPricingView(tx) }
  })
}
