// The government's Activity section: the latest trips booked and bills issued across every company,
// newest first, a page at a time. It's for agents and supervisors following what's happening, so it
// carries no revenue figures (the admin's dashboard does).
//
// Both lists read the live tables only: what's recent is never archived (finished trips move after
// HOT_DAYS), and the live tables have the statistics the all_* views lack. Each page picks its ids
// through an index on the creation time (manifests(created_at, status), payments(created_at,
// status, amount)), then joins the details to those ids alone.
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { certificates, companies, getDb, manifests, payments, vehicles } from '../db'
import type { ActivityBill, ActivityQuery, ActivityTrip } from '@amd/shared/billing'
import { DEFAULT_PAGE_SIZE, isPageSize, type Page } from '@amd/shared/paging'
import { SEARCH_CAP } from './govtTrips'

interface Paging {
  page: number
  pageSize: Page<unknown>['pageSize']
}

const pagingOf = (query: ActivityQuery): Paging => ({
  pageSize: isPageSize(query.pageSize) ? query.pageSize : DEFAULT_PAGE_SIZE,
  page: Number.isInteger(query.page) && (query.page as number) > 0 ? (query.page as number) : 1
})

// How many rows there are, up to SEARCH_CAP (counting every trip of a month exactly isn't worth
// it here), and the page asked for, kept within them
function capped(
  found: number,
  { page, pageSize }: Paging
): Paging & { total: number; more: boolean } {
  const total = Math.min(found, SEARCH_CAP)
  const last = Math.max(1, Math.ceil(total / pageSize))
  return { total, more: found > SEARCH_CAP, page: Math.min(page, last), pageSize }
}

// Trips booked, newest first. Drafts are left out: a company may still change or delete them.
export async function latestTrips(query: ActivityQuery): Promise<Page<ActivityTrip>> {
  const db = getDb()
  const booked = ne(manifests.status, 'draft')
  const [{ found }] = await db.execute<{ found: number }>(sql`
    SELECT count(*)::int AS found FROM (
      SELECT 1 FROM ${manifests} WHERE ${booked} LIMIT ${SEARCH_CAP + 1}) t`)
  const paging = capped(found, pagingOf(query))
  const ids = (
    await db
      .select({ id: manifests.id })
      .from(manifests)
      .where(booked)
      .orderBy(desc(manifests.createdAt), desc(manifests.id))
      .limit(paging.pageSize)
      .offset((paging.page - 1) * paging.pageSize)
  ).map((r) => r.id)
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({
            manifestId: manifests.id,
            manifestNo: certificates.manifestNo,
            billId: payments.billId,
            companyName: companies.name,
            plateNumber: vehicles.plateNumber,
            originCityId: manifests.originCityId,
            destinationCityId: manifests.destinationCityId,
            departureAt: manifests.departureAt,
            createdAt: manifests.createdAt,
            amount: manifests.taxAmount,
            status: manifests.status
          })
          .from(manifests)
          .innerJoin(vehicles, eq(manifests.vehicleId, vehicles.id))
          .innerJoin(companies, eq(manifests.companyId, companies.id))
          .leftJoin(
            payments,
            and(eq(payments.manifestId, manifests.id), ne(payments.status, 'expired'))
          )
          .leftJoin(certificates, eq(certificates.manifestId, manifests.id))
          .where(inArray(manifests.id, ids))
          .orderBy(desc(manifests.createdAt), desc(manifests.id))
  return {
    rows: rows.map(({ departureAt, createdAt, ...row }) => ({
      ...row,
      departureAt: departureAt.getTime(),
      createdAt: createdAt.getTime()
    })),
    total: paging.total,
    overall: paging.total,
    page: paging.page,
    pageSize: paging.pageSize,
    more: paging.more
  }
}

// Bills issued, newest first, with their payment's status (paid, waiting, cancelled)
export async function latestBills(query: ActivityQuery): Promise<Page<ActivityBill>> {
  const db = getDb()
  const [{ found }] = await db.execute<{ found: number }>(sql`
    SELECT count(*)::int AS found FROM (SELECT 1 FROM ${payments} LIMIT ${SEARCH_CAP + 1}) t`)
  const paging = capped(found, pagingOf(query))
  const ids = (
    await db
      .select({ id: payments.id })
      .from(payments)
      .orderBy(desc(payments.createdAt), desc(payments.id))
      .limit(paging.pageSize)
      .offset((paging.page - 1) * paging.pageSize)
  ).map((r) => r.id)
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({
            manifestId: payments.manifestId,
            billId: payments.billId,
            createdAt: payments.createdAt,
            paidAt: payments.paidAt,
            status: payments.status,
            amount: payments.amount,
            companyName: companies.name,
            plateNumber: vehicles.plateNumber,
            originCityId: manifests.originCityId,
            destinationCityId: manifests.destinationCityId
          })
          .from(payments)
          .innerJoin(manifests, eq(payments.manifestId, manifests.id))
          .innerJoin(vehicles, eq(manifests.vehicleId, vehicles.id))
          .innerJoin(companies, eq(manifests.companyId, companies.id))
          .where(inArray(payments.id, ids))
          .orderBy(desc(payments.createdAt), desc(payments.id))
  return {
    rows: rows.map(({ createdAt, paidAt, ...row }) => ({
      ...row,
      createdAt: createdAt.getTime(),
      paidAt: paidAt?.getTime() ?? null
    })),
    total: paging.total,
    overall: paging.total,
    page: paging.page,
    pageSize: paging.pageSize,
    more: paging.more
  }
}
