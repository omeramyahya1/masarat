// E-Sali clears every unpaid bill ID at midnight. Each bill carries its midnight (expires_at, the
// next 00:00 Sudan time after it was issued); this job, every few minutes on one instance, settles
// the pending bills past it: it asks E-Sali first, so a bill paid before midnight but not yet
// refreshed is still recorded (with its receipt and manifest), and expires the rest. The trip
// stays billed with its bill expired, and the company generates a new bill ID
// (services/billing.ts generateBill). Running every few minutes from the expiry onwards, rather
// than once at midnight, also catches up after the API was down.
import { and, asc, eq, gte, lte } from 'drizzle-orm'
import { getDb, manifests, payments } from '../db'
import { log } from '../log'
import { settleBill } from './billing'

export const billExpiryLimits = { batch: 500 }
// A run stops after this long and leaves the rest for the next one
const RUN_BUDGET_MS = 4 * 60 * 1000

export interface ExpiryRun {
  paid: number
  expired: number
  // Bills that couldn't be settled this time (logged; tried again next run)
  failed: number
}

export async function expireDueBills(now = new Date()): Promise<ExpiryRun> {
  const started = Date.now()
  const run: ExpiryRun = { paid: 0, expired: 0, failed: 0 }
  let afterId = 0
  for (;;) {
    // The pending bills past their midnight, through their partial index, in id order so a bill
    // E-Sali still reports pending (it shouldn't after midnight) isn't read again in this run
    const due = await getDb()
      .select({
        payment: payments,
        trip: { id: manifests.id, category: manifests.category, arrivalAt: manifests.arrivalAt }
      })
      .from(payments)
      .innerJoin(manifests, eq(payments.manifestId, manifests.id))
      .where(
        and(
          eq(payments.status, 'pending'),
          lte(payments.expiresAt, now),
          // Keyset over ids
          gte(payments.id, afterId)
        )
      )
      .orderBy(asc(payments.id))
      .limit(billExpiryLimits.batch)
    for (const { payment, trip } of due) {
      afterId = payment.id + 1
      // One bill E-Sali (or the database) fails on doesn't hold up the others: it's logged, and
      // the next run tries it again
      try {
        const outcome = await settleBill(trip, payment, now)
        if (outcome === 'paid') run.paid++
        else if (outcome === 'expired') run.expired++
      } catch (err) {
        run.failed++
        log.error('Settling an unpaid bill failed', err, { paymentId: payment.id })
      }
    }
    if (due.length < billExpiryLimits.batch) break
    if (Date.now() - started > RUN_BUDGET_MS) {
      log.info('Bill expiry stopped at its time budget; the next run carries on', run)
      break
    }
  }
  if (run.paid + run.expired + run.failed > 0) log.info('Unpaid bills settled after midnight', run)
  return run
}
