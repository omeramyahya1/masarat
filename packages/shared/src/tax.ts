// Trip cost and tax calculation, shared so the renderer can preview exactly what the main process
// saves
import {
  CARGO_TYPES,
  QUANTITY_UNITS,
  toVehicleUnit,
  type CargoItem,
  type CargoRateRecord,
  type CargoType
} from './fleet'

interface Point {
  lat: number
  lng: number
}

const EARTH_RADIUS_KM = 6371

// Roads are longer than the straight line between two cities; this approximates the detour
// until a real routing service is integrated
export const ROAD_FACTOR = 1.3

export function haversineKm(a: Point, b: Point): number {
  const rad = (deg: number): number => (deg * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h))
}

// Estimated road distance, in whole km
export function estimateRoadKm(origin: Point, destination: Point): number {
  return Math.round(haversineKm(origin, destination) * ROAD_FACTOR)
}

// What pricing_rates holds a rate for: each cargo type, and a passenger seat
export const PRICING_CODES = [...CARGO_TYPES, 'passenger'] as const
export type PricingCode = (typeof PRICING_CODES)[number]
export const RATE_UNITS = QUANTITY_UNITS
export const PASSENGER_RATE_CODE = 'passenger'

// The pricing rates, as the government admin sets them (services/pricingRates.ts): SDG per km per
// `perQuantity` of the unit (tons or liters) for a cargo type, or per km per seat for a ticket. The
// unit is fixed per code; a ticket is always per one seat.
export const MAX_RATE_PER_KM = 1_000_000
export const MAX_PER_QUANTITY = 100_000

export interface PricingRateRecord {
  code: PricingCode
  ratePerKm: number
  unit: (typeof RATE_UNITS)[number]
  perQuantity: number
}

export interface PricingRateInput {
  ratePerKm: number
  perQuantity: number
}

// A rate in range: whole SDG per km from 0, per a whole quantity from 1 (a seat is always 1)
export const isPricingRateInput = (code: PricingCode, input: PricingRateInput): boolean =>
  Number.isInteger(input.ratePerKm) &&
  input.ratePerKm >= 0 &&
  input.ratePerKm <= MAX_RATE_PER_KM &&
  Number.isInteger(input.perQuantity) &&
  input.perQuantity >= 1 &&
  input.perQuantity <= MAX_PER_QUANTITY &&
  (code !== PASSENGER_RATE_CODE || input.perQuantity === 1)

// What can change about a rate; each change is logged (pricing_changes)
export const PRICING_FIELDS = ['ratePerKm', 'perQuantity'] as const
export type PricingField = (typeof PRICING_FIELDS)[number]

export interface PricingChange {
  code: PricingCode
  field: PricingField
  oldValue: number
  newValue: number
  // The government user's full name
  changedBy: string
  changedAt: number
}

export interface PricingView {
  // Cargo types in the reference data's order, then the ticket rate
  rates: PricingRateRecord[]
  // Newest first
  history: PricingChange[]
}

// A passenger ticket: ratePerKm per seat × distance, in whole SDG
export const calculateTicketPrice = (ratePerKm: number, distanceKm: number): number =>
  Math.round(ratePerKm * distanceKm)

// trip cost = ratePerKm * distanceKm * (quantity / perQuantity), in whole SDG
export function calculateTripCost(
  rate: Pick<CargoRateRecord, 'ratePerKm' | 'perQuantity'>,
  distanceKm: number,
  quantity: number
): number {
  return Math.round((rate.ratePerKm * distanceKm * quantity) / rate.perQuantity)
}

// Each item priced at its cargo type's rate (its quantity converted to the rate's unit, which is
// the vehicle's). The trip cost is the sum; the main type is the one that costs the most.
// Null if an item's type has no rate.
export function calculateItemsCost(
  items: readonly Pick<CargoItem, 'cargoType' | 'quantity' | 'unit'>[],
  rates: readonly CargoRateRecord[],
  distanceKm: number
): { costs: number[]; total: number; mainType: CargoType | null } | null {
  const costs: number[] = []
  const byType = new Map<CargoType, number>()
  for (const item of items) {
    const rate = rates.find((r) => r.cargoType === item.cargoType)
    if (!rate) return null
    const cost = calculateTripCost(rate, distanceKm, toVehicleUnit(item.quantity, item.unit))
    costs.push(cost)
    byType.set(item.cargoType, (byType.get(item.cargoType) ?? 0) + cost)
  }
  let mainType: CargoType | null = null
  for (const [type, cost] of byType) {
    if (mainType === null || cost > (byType.get(mainType) ?? 0)) mainType = type
  }
  return { costs, total: costs.reduce((sum, cost) => sum + cost, 0), mainType }
}

// The taxes and fees on a bill ("charges"), managed by the government admin in Taxes and fees.
// A charge is a percentage of the trip cost (in basis points) or a fixed amount (whole SDG), and has
// its own value for cargo trips and for passenger trips: a null value means it isn't charged on
// that kind of trip. The four built-in ones can be renamed, changed and switched off but not
// removed; the admin adds custom ones.
export const CHARGE_KINDS = ['percent', 'fixed'] as const
export type ChargeKind = (typeof CHARGE_KINDS)[number]

export const TRIP_CATEGORIES = ['cargo', 'passenger'] as const
export type TripCategory = (typeof TRIP_CATEGORIES)[number]

export const BUILTIN_CHARGE_CODES = ['vat', 'business_profit', 'locality', 'manifest_fee'] as const

// The charges AMD itself sets, not the government: the manifest fee (رسوم المنفيست) is the
// platform's: a percentage of the trip cost (2% by default) or a fixed amount. The government sees
// it on every bill but can't change it; only the platform admin can, from ops.amd.gov.sd
// (services/opsFee.ts)
export const PLATFORM_CHARGE_CODES: readonly string[] = ['manifest_fee']
export const MANIFEST_FEE_CODE = 'manifest_fee'
export const isPlatformCharge = (charge: Pick<ChargeRecord, 'code'>): boolean =>
  PLATFORM_CHARGE_CODES.includes(charge.code)

// Percentages are stored as basis points: 1700 = 17.00%
export const MAX_TAX_BPS = 10_000
// The largest fixed fee, in SDG
export const MAX_FEE = 1_000_000
export const MAX_CHARGE_NAME_LENGTH = 60

export interface ChargeRecord {
  id: number
  // The built-in ones' codes, or custom_<id>
  code: string
  name: string
  nameAr: string
  kind: ChargeKind
  // Basis points for a percentage, SDG for a fixed fee; null: not charged on that kind of trip
  cargoValue: number | null
  passengerValue: number | null
  // Switched off: not charged on new bills (bills already issued keep their lines)
  active: boolean
  builtin: boolean
}

// A line of a bill, frozen with the bill: the charge's name and value then. rateBps is null for a
// fixed fee.
export interface TaxLine {
  code: string
  name: string
  nameAr: string
  rateBps: number | null
  amount: number
}

export const chargeValueFor = (
  charge: Pick<ChargeRecord, 'cargoValue' | 'passengerValue'>,
  category: TripCategory
): number | null => (category === 'cargo' ? charge.cargoValue : charge.passengerValue)

// The active charges with a value for this kind of trip: the percentages first, each rounded to
// whole SDG, then the fixed fees, each in the order given. The total is their sum.
export function calculateCharges(
  tripCost: number,
  charges: readonly ChargeRecord[],
  category: TripCategory
): { lines: TaxLine[]; total: number } {
  const applied = charges.filter((c) => c.active && chargeValueFor(c, category) !== null)
  const line = (charge: ChargeRecord): TaxLine => {
    const value = chargeValueFor(charge, category) ?? 0
    const base = { code: charge.code, name: charge.name, nameAr: charge.nameAr }
    return charge.kind === 'percent'
      ? { ...base, rateBps: value, amount: Math.round((tripCost * value) / MAX_TAX_BPS) }
      : { ...base, rateBps: null, amount: value }
  }
  const lines = [
    ...applied.filter((c) => c.kind === 'percent').map(line),
    ...applied.filter((c) => c.kind === 'fixed').map(line)
  ]
  return { lines, total: lines.reduce((sum, l) => sum + l.amount, 0) }
}

// A value in range for its kind: whole basis points up to 100%, or whole SDG up to MAX_FEE
export const isChargeValue = (kind: ChargeKind, value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= (kind === 'percent' ? MAX_TAX_BPS : MAX_FEE)

// A value as typed: a percentage ("17", "12.5", up to 2 decimals) stored as basis points, or a
// whole amount in SDG; null when it isn't one in range
export function parseChargeValue(kind: ChargeKind, text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (kind === 'percent') {
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null
    const bps = Math.round(Number(trimmed) * 100)
    return isChargeValue(kind, bps) ? bps : null
  }
  const amount = Number(trimmed)
  return isChargeValue(kind, amount) ? amount : null
}

// A stored value back as the form shows it ("" when not charged)
export const chargeValueText = (kind: ChargeKind, value: number | null): string =>
  value === null ? '' : kind === 'percent' ? String(value / 100) : String(value)

// What can change about a charge; each change is logged
export const CHARGE_FIELDS = [
  'created',
  'name',
  'nameAr',
  'cargoValue',
  'passengerValue',
  'active',
  // Only the manifest fee's kind changes (by the platform admin, services/opsFee.ts)
  'kind'
] as const
export type ChargeField = (typeof CHARGE_FIELDS)[number]

// A logged change. Values as text: a number (basis points or SDG), a name, "true"/"false", or
// null for "doesn't apply"
export interface ChargeChange {
  chargeId: number
  // The charge's name and kind now, to label the entry
  name: string
  nameAr: string
  kind: ChargeKind
  field: ChargeField
  oldValue: string | null
  newValue: string | null
  // The kinds the old and new values were in (a value field only; null for a null value)
  oldValueKind: ChargeKind | null
  newValueKind: ChargeKind | null
  // Full name of the government user who made it; null when the platform made it (the manifest
  // fee, changed from ops.amd.gov.sd): the government sees "AMD platform", not who
  changedBy: string | null
  changedAt: number
}

export interface ChargesView {
  charges: ChargeRecord[]
  // Newest first
  history: ChargeChange[]
}

// A new charge, or a change to one (its kind is fixed once created)
export interface ChargeInput {
  name: string
  nameAr: string
  kind: ChargeKind
  cargoValue: number | null
  passengerValue: number | null
  active: boolean
}
