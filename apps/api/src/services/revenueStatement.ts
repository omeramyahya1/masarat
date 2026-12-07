// The platform admin's monthly revenue statement (ops.masarat.com → Statements): Masarat's manifest
// fees for one month, to ask the Ministry of Finance to transfer them. Built by the export worker,
// like the government's data exports (services/exportWorker.ts), as one Arabic Excel workbook:
//   - a summary: the month, the total due, and the bills and amount for cargo and passenger trips
//   - the same per day
//   - optionally every bill (bill ID, receipt number, when it was paid, trip, kind, company, fee),
//     so the ministry can check it line by line
// A bill counts in the month E-Sali reported it paid (Sudan time); there are no refunds, so a trip
// revoked afterwards still counts. It reads exact data (the bills' own manifest_fee lines, live
// and archived), on the read replica when there is one.
import { createWriteStream, mkdirSync, rmSync } from 'fs'
import { finished } from 'stream/promises'
import { join } from 'path'
import { randomBytes } from 'crypto'
import ExcelJS from 'exceljs'
import { sql, type SQL } from 'drizzle-orm'
import { MANIFEST_FEE_CODE, TRIP_CATEGORIES, type TripCategory } from '@masarat/shared/tax'
import type { ExportRows } from '@masarat/shared/exports'
import type { RevenueStatementInput } from '@masarat/shared/ops'
import { config } from '../config'
import { getReadDb } from '../db'
import { EXPORTS_DIR, asSudanWallClock, exportLimits, type ExportResult } from './exports'

// The month's first day and the next month's (YYYY-MM-DD)
function monthBounds(month: string): { from: string; to: string } {
  const [year, m] = month.split('-').map(Number)
  const next = m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`
  return { from: `${month}-01`, to: `${next}-01` }
}

// The paid bills with their manifest fee line (aliases p, c, m), and the month's condition on them
const BILLS = sql`
  all_payments p
  JOIN all_manifest_charges c ON c.manifest_id = p.manifest_id AND c.code = ${MANIFEST_FEE_CODE}
  JOIN all_manifests m ON m.id = p.manifest_id`
const inMonth = (from: string, to: string): SQL =>
  sql`p.status = 'paid' AND p.paid_at >= ${from}::date AND p.paid_at < ${to}::date`

type DayRow = {
  day: string
  category: TripCategory
  bills: number
  amount: number
}

type BillRow = {
  id: number
  paid_at: Date
  // paid_at to the microsecond, for the next batch's keyset (a Date keeps milliseconds only)
  paid_key: string
  bill_id: string
  certificate_no: string | null
  manifest_id: number
  category: TripCategory
  company: string
  amount: number
}

export async function revenueStatement(input: RevenueStatementInput): Promise<ExportResult> {
  const { from, to } = monthBounds(input.month)
  const folder = join(EXPORTS_DIR(), randomBytes(12).toString('hex'))
  const cleanup = (): void => rmSync(folder, { recursive: true, force: true })

  // One snapshot (repeatable read): the totals, the row count and every bill batch see the same
  // payments, so a bill paid meanwhile can't appear in one sheet and not the others. A failure
  // anywhere, the commit included, removes the folder.
  try {
    return await getReadDb().transaction((tx) => build(tx, input, from, to, folder, cleanup), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only'
    })
  } catch (err) {
    cleanup()
    throw err
  }
}

async function build(
  tx: Parameters<Parameters<ReturnType<typeof getReadDb>['transaction']>[0]>[0],
  input: RevenueStatementInput,
  from: string,
  to: string,
  folder: string,
  cleanup: () => void
): Promise<ExportResult> {
  const label = input.labels
  await tx.execute(
    sql`SET LOCAL statement_timeout = ${sql.raw(String(Math.round(config.exportStatementTimeoutMs)))}`
  )
  const days = await tx.execute<DayRow>(sql`
      SELECT p.paid_at::date::text AS day, m.category, count(*)::int AS bills,
             sum(c.amount)::float8 AS amount
      FROM ${BILLS}
      WHERE ${inMonth(from, to)}
      GROUP BY 1, 2 ORDER BY 1, 2`)
  const billCount = days.reduce((sum, d) => sum + d.bills, 0)
  const rows: ExportRows = { days: new Set(days.map((d) => d.day)).size }
  if (input.includeBills) rows.bills = billCount
  if ((rows.bills ?? 0) > exportLimits.excelRows) {
    return { ok: false as const, error: 'export_too_large_for_excel' as const, rows }
  }

  mkdirSync(folder, { recursive: true })
  const file = {
    name: `masarat-statement-${input.month}.xlsx`,
    path: join(folder, 'statement.xlsx')
  }
  const out = createWriteStream(file.path)
  // ExcelJS only listens for the stream's errors when it finishes: one before that (a full disk)
  // is kept here and fails the statement at the next step, instead of crashing the worker
  let streamError: Error | null = null
  out.on('error', (err) => {
    streamError = err
  })
  const check = (): void => {
    if (streamError) throw streamError
  }
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: out,
    useStyles: true,
    useSharedStrings: false
  })
  workbook.creator = 'Masarat'
  workbook.created = new Date()
  const sheetOf = (name: string, widths: number[]): ExcelJS.Worksheet => {
    const sheet = workbook.addWorksheet(name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }]
    })
    sheet.columns = widths.map((width) => ({ width }))
    return sheet
  }
  const header = (sheet: ExcelJS.Worksheet, cells: string[]): void => {
    const row = sheet.addRow(cells)
    row.font = { bold: true }
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF4F9' } } // brand-50
    row.commit()
  }

  try {
    // The totals, per kind of trip
    const byKind = (category: TripCategory): { bills: number; amount: number } =>
      days
        .filter((d) => d.category === category)
        .reduce((t, d) => ({ bills: t.bills + d.bills, amount: t.amount + d.amount }), {
          bills: 0,
          amount: 0
        })
    const total = days.reduce((sum, d) => sum + d.amount, 0)
    const summary = sheetOf(label.sheetSummary, [34, 18, 18])
    header(summary, [label.title, '', ''])
    for (const cells of [
      [label.month, input.month, ''],
      [label.generatedAt, asSudanWallClock(new Date()), ''],
      ['', label.bills, label.amount],
      ...TRIP_CATEGORIES.map((category) => {
        const kind = byKind(category)
        return [label[category], kind.bills, kind.amount]
      }),
      [label.totalDue, billCount, total],
      [label.note, '', '']
    ]) {
      summary.addRow(cells).commit()
    }
    summary.getColumn(2).numFmt = '#,##0'
    summary.getColumn(3).numFmt = '#,##0'
    summary.commit()

    // Per day: each kind's bills and amount, and the day's total
    const perDay = sheetOf(label.sheetDays, [12, 12, 14, 12, 14, 14])
    header(perDay, [
      label.day,
      `${label.cargo} (${label.bills})`,
      `${label.cargo} (${label.amount})`,
      `${label.passenger} (${label.bills})`,
      `${label.passenger} (${label.amount})`,
      label.total
    ])
    for (const day of [...new Set(days.map((d) => d.day))]) {
      const of = (category: TripCategory): DayRow | undefined =>
        days.find((d) => d.day === day && d.category === category)
      const cargo = of('cargo')
      const passenger = of('passenger')
      perDay
        .addRow([
          // DD/MM/YYYY, like every date in the system
          `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`,
          cargo?.bills ?? 0,
          cargo?.amount ?? 0,
          passenger?.bills ?? 0,
          passenger?.amount ?? 0,
          (cargo?.amount ?? 0) + (passenger?.amount ?? 0)
        ])
        .commit()
    }
    perDay.commit()

    // Every bill, oldest first, read in keyset batches so the month never sits in memory
    if (input.includeBills) {
      const bills = sheetOf(label.sheetBills, [18, 26, 18, 10, 10, 28, 12])
      header(bills, [
        label.paidAt,
        label.billId,
        label.receiptNo,
        label.trip,
        label.kind,
        label.company,
        label.amount
      ])
      bills.getColumn(1).numFmt = 'dd/mm/yyyy hh:mm'
      let after: { key: string; id: number } | null = null
      for (;;) {
        const batch: BillRow[] = await tx.execute<BillRow>(sql`
            SELECT p.id, p.paid_at, p.paid_at::text AS paid_key, p.bill_id, cert.certificate_no,
                   m.id AS manifest_id, m.category, co.name AS company, c.amount
            FROM ${BILLS}
            JOIN companies co ON co.id = m.company_id
            LEFT JOIN all_certificates cert ON cert.manifest_id = m.id
            WHERE ${inMonth(from, to)}
              ${after ? sql`AND (p.paid_at, p.id) > (${after.key}::timestamptz, ${after.id})` : sql``}
            ORDER BY p.paid_at, p.id
            LIMIT ${exportLimits.batch}`)
        for (const bill of batch) {
          bills
            .addRow([
              asSudanWallClock(new Date(bill.paid_at)),
              bill.bill_id,
              bill.certificate_no ?? '',
              bill.manifest_id,
              label[bill.category],
              bill.company,
              bill.amount
            ])
            .commit()
        }
        check()
        if (batch.length < exportLimits.batch) break
        const lastBill = batch[batch.length - 1]
        after = { key: lastBill.paid_key, id: lastBill.id }
      }
      bills.commit()
    }

    check()
    await workbook.commit()
    await finished(out)
  } catch (err) {
    out.destroy()
    throw err
  }
  return { ok: true as const, data: { download: file, files: [file], rows, cleanup } }
}
