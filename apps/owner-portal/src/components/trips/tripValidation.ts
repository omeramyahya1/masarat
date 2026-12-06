// What the trip form checks before saving, field by field, so each field that needs fixing can
// be marked where it is. The values are translation keys (trips.errors.*). The API checks the same
// rules again (services/trips.ts); its error codes are mapped onto the fields in fieldOfServerError.
import { normalizePhone, type FleetErrorCode, type Party } from '@masarat/shared/fleet'
import { normalizeIdNumber } from '@masarat/shared/passengers'
import { sudanInstant } from '@masarat/shared/settings'
import { plateValueToString, type PlateValue } from '@masarat/ui/lib/plateValue'
import type { ItemDraft } from './itemDrafts'
import { orphanInfants, seatConflicts, type PassengerDraft } from './passengerDrafts'

export type TripField = 'branch' | 'vehicle' | 'origin' | 'destination' | 'departure' | 'arrival'
export type ItemField = 'cargoType' | 'name' | 'quantity' | 'packageCount'
export type PassengerField = 'fullName' | 'idNumber' | 'seatNo'
export type PartyField = 'phone'

export interface TripErrors {
  fields: Partial<Record<TripField, string>>
  // By the row's position
  trailers: Record<number, string>
  // By the row's key
  items: Record<number, Partial<Record<ItemField, string>>>
  passengers: Record<number, Partial<Record<PassengerField, string>>>
  shipper: Partial<Record<PartyField, string>>
  receiver: Partial<Record<PartyField, string>>
  // A problem of the whole trip rather than of one field (more than the vehicle carries)
  form: FleetErrorCode | null
}

export const NO_TRIP_ERRORS: TripErrors = {
  fields: {},
  trailers: {},
  items: {},
  passengers: {},
  shipper: {},
  receiver: {},
  form: null
}

export function hasTripErrors(errors: TripErrors): boolean {
  return (
    errors.form !== null ||
    Object.keys(errors.fields).length > 0 ||
    Object.keys(errors.trailers).length > 0 ||
    Object.keys(errors.items).length > 0 ||
    Object.keys(errors.passengers).length > 0 ||
    Object.keys(errors.shipper).length > 0 ||
    Object.keys(errors.receiver).length > 0
  )
}

export interface TripFormValues {
  needsBranch: boolean
  branchId: string
  vehicleId: string
  // The vehicle's plate and capacity once one is chosen
  vehicle: { plateNumber: string; capacity: number } | null
  passengerTrip: boolean
  originId: string
  destinationId: string
  departureAt: string
  arrivalAt: string
  trailers: PlateValue[]
  items: ItemDraft[]
  // The items' total in the vehicle's unit
  itemsTotal: number
  passengers: PassengerDraft[]
  shipper: Party
  receiver: Party
}

const validPhone = (phone: string): boolean => !phone.trim() || normalizePhone(phone) !== null

export function validateTrip(v: TripFormValues): TripErrors {
  const errors: TripErrors = {
    fields: {},
    trailers: {},
    items: {},
    passengers: {},
    shipper: {},
    receiver: {},
    form: null
  }
  const { fields } = errors

  if (v.needsBranch && !v.branchId) fields.branch = 'trips.errors.branch'
  if (!v.vehicleId || !v.vehicle) fields.vehicle = 'trips.errors.required'
  if (!v.originId) fields.origin = 'trips.errors.required'
  if (!v.destinationId) fields.destination = 'trips.errors.required'
  else if (v.destinationId === v.originId) fields.destination = 'trips.errors.sameRoute'

  const departure = sudanInstant(v.departureAt)
  const arrival = sudanInstant(v.arrivalAt)
  if (departure === null) fields.departure = 'trips.errors.date'
  if (arrival === null) fields.arrival = 'trips.errors.date'
  else if (departure !== null && arrival <= departure) fields.arrival = 'trips.errors.arrival'

  if (v.passengerTrip) {
    const conflicts = seatConflicts(v.passengers)
    const orphans = orphanInfants(v.passengers)
    const seats = v.vehicle?.capacity ?? 0
    for (const p of v.passengers) {
      const row: Partial<Record<PassengerField, string>> = {}
      if (!p.fullName.trim()) row.fullName = 'trips.errors.required'
      if (p.idNumber.trim() !== '' && !normalizeIdNumber(p.idType, p.idNumber)) {
        row.idNumber = `trips.errors.idNumber.${p.idType}`
      }
      const seat = Number(p.seatNo)
      if (!p.seatNo) row.seatNo = 'trips.errors.required'
      else if (seat < 1 || seat > seats) row.seatNo = 'trips.errors.seatRange'
      else if (conflicts.has(p.seatNo)) row.seatNo = 'trips.errors.seatTaken'
      else if (orphans.has(p.key)) row.seatNo = 'trips.errors.infantSeat'
      if (Object.keys(row).length > 0) errors.passengers[p.key] = row
    }
    const tickets = v.passengers.filter((p) => !p.isInfant).length
    if (v.vehicle && tickets > v.vehicle.capacity) errors.form = 'over_capacity'
  } else {
    for (const item of v.items) {
      const row: Partial<Record<ItemField, string>> = {}
      const quantity = Number(item.quantity)
      if (!item.cargoType) row.cargoType = 'trips.errors.required'
      if (!item.name.trim()) row.name = 'trips.errors.required'
      if (!(quantity > 0) || !Number.isFinite(quantity)) row.quantity = 'trips.errors.quantity'
      if (item.packageCount !== '' && Number(item.packageCount) === 0) {
        row.packageCount = 'trips.errors.packageCount'
      }
      if (Object.keys(row).length > 0) errors.items[item.key] = row
    }
    if (v.vehicle && v.itemsTotal > v.vehicle.capacity) errors.form = 'over_capacity'

    // Rows left completely empty are dropped; any other row has to be a valid plate, used once,
    // and not the vehicle's own
    const seen = new Set<string>()
    v.trailers.forEach((plate, index) => {
      if (!plate.code && !plate.series && !plate.number) return
      const text = plateValueToString(plate)
      if (text === null) errors.trailers[index] = 'trips.errors.plate'
      else if (text === v.vehicle?.plateNumber || seen.has(text)) {
        errors.trailers[index] = 'trips.errors.plateRepeated'
      }
      if (text) seen.add(text)
    })

    if (!validPhone(v.shipper.phone)) errors.shipper.phone = 'trips.errors.phone'
    if (!validPhone(v.receiver.phone)) errors.receiver.phone = 'trips.errors.phone'
  }
  return errors
}

// The field an error from the API points at, when it points at one
export function fieldOfServerError(code: FleetErrorCode): TripField | null {
  switch (code) {
    case 'branch_required':
    case 'branch_not_found':
    case 'branch_inactive':
      return 'branch'
    case 'vehicle_not_found':
      return 'vehicle'
    case 'same_route':
      return 'destination'
    case 'invalid_date':
      return 'departure'
    case 'invalid_arrival':
      return 'arrival'
    default:
      return null
  }
}
