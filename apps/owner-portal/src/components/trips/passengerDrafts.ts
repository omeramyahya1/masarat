// Passenger rows as the trip form edits them
import type { IdType, PassengerRecord } from '@masarat/shared/passengers'

// A passenger row as typed; the seat stays a string until the form is submitted
export interface PassengerDraft {
  key: number
  fullName: string
  idType: IdType
  idNumber: string
  seatNo: string
  isInfant: boolean
  notes: string
}

let nextKey = 0
export const newPassengerDraft = (passenger?: PassengerRecord, seatNo = ''): PassengerDraft => ({
  key: nextKey++,
  fullName: passenger?.fullName ?? '',
  idType: passenger?.idType ?? 'national_id',
  idNumber: passenger?.idNumber ?? '',
  seatNo: passenger ? String(passenger.seatNo) : seatNo,
  isInfant: passenger?.isInfant ?? false,
  notes: passenger?.notes ?? ''
})

// Seats are compared as numbers: "01" and "1" are the same seat, as the saved trip has it
const seatOf = (p: PassengerDraft): number => Number(p.seatNo)

// Infants on a seat nobody with a ticket has
export function orphanInfants(passengers: readonly PassengerDraft[]): Set<number> {
  const seats = new Set(passengers.filter((p) => !p.isInfant && p.seatNo).map(seatOf))
  return new Set(passengers.filter((p) => p.isInfant && !seats.has(seatOf(p))).map((p) => p.key))
}

// Seats taken by more than one passenger (infants share their parent's seat), as typed: "01" and
// "1" both, when two passengers have seat 1
export function seatConflicts(passengers: readonly PassengerDraft[]): Set<string> {
  const typed = new Map<number, Set<string>>()
  const count = new Map<number, number>()
  for (const p of passengers) {
    if (p.isInfant || !p.seatNo) continue
    const seat = seatOf(p)
    count.set(seat, (count.get(seat) ?? 0) + 1)
    typed.set(seat, (typed.get(seat) ?? new Set()).add(p.seatNo))
  }
  const conflicts = new Set<string>()
  for (const [seat, n] of count) if (n > 1) for (const text of typed.get(seat)!) conflicts.add(text)
  return conflicts
}

// Separators between notes: spaces, commas (Arabic too) and semicolons
const SEPARATOR = '[\\s,،؛;]'

// The notes without the infant note (in any of its languages, as a whole word), and without the
// separator it leaves behind: "رضيع، الجنسية سوداني" → "الجنسية سوداني"
export function withoutInfantNote(notes: string, words: readonly string[]): string {
  let rest = notes
  for (const word of words) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    rest = rest.replace(new RegExp(`(^|${SEPARATOR})${escaped}(?=$|${SEPARATOR})`, 'giu'), '$1')
  }
  return rest
    .replace(new RegExp(`${SEPARATOR}{2,}`, 'gu'), (gap) =>
      gap.includes('؛')
        ? '؛ '
        : gap.includes('،')
          ? '، '
          : gap.includes(',')
            ? ', '
            : gap.includes(';')
              ? '; '
              : ' '
    )
    .replace(new RegExp(`^${SEPARATOR}+|${SEPARATOR}+$`, 'gu'), '')
}
