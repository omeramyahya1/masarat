// A checkpoint officer's view of a manifest (`govt.checkpoint`): the trip a QR code or a document
// number points to, with its receipt and full manifest, as the government sees it (the driver,
// the cargo or the passengers). The public verify page keeps showing nothing personal; this is
// only for signed-in officers (and the government admin). Each view is logged with who opened it.
import { eq } from 'drizzle-orm'
import { getDb, tripViews } from '../db'
import { log } from '../log'
import { QR_TOKEN_PATTERN, type TripDetails } from '@amd/shared/billing'
import type { FleetResult } from '@amd/shared/fleet'
import { getTripDetails } from './billing'

// Live and archived trips alike: an officer may check an older manifest
const { certificates } = tripViews

// A receipt (MSR-), cargo manifest (MNF-) or passenger manifest (PSG-) number, as typed
const DOCUMENT_NO = /^(MSR|MNF|PSG)-(\d{4})-(\d{6,})$/

async function tripOf(where: ReturnType<typeof eq>): Promise<number | null> {
  // Pinned by one indexed column of the certificates, never a join through the views
  const [row] = await getDb()
    .select({ manifestId: certificates.manifestId })
    .from(certificates)
    .where(where)
    .limit(1)
  return row?.manifestId ?? null
}

export async function tripIdByToken(token: string): Promise<number | null> {
  if (!QR_TOKEN_PATTERN.test(token)) return null
  return tripOf(eq(certificates.qrToken, token))
}

export async function tripIdByNumber(raw: string): Promise<number | null> {
  const number = raw.trim().toUpperCase().replace(/\s+/g, '')
  const match = DOCUMENT_NO.exec(number)
  if (!match) return null
  return tripOf(
    match[1] === 'MSR'
      ? eq(certificates.certificateNo, number)
      : eq(certificates.manifestNo, number)
  )
}

// The trip's page as the government sees it, without its attachments (an officer checks the
// documents, not the company's uploads)
export async function checkpointView(
  manifestId: number | null,
  officerId: number
): Promise<FleetResult<TripDetails>> {
  if (manifestId === null) return { ok: false, error: 'manifest_not_found' }
  const details = await getTripDetails(null, manifestId)
  if (!details.ok) return details
  log.info('Checkpoint view', { manifestId, officerId })
  return {
    ok: true,
    data: { ...details.data, trip: { ...details.data.trip, documents: [] }, reports: [] }
  }
}
