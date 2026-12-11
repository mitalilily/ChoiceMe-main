import { createHash } from 'crypto'
import { ShiprocketError } from './shiprocketApi.service'

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()
export const shiprocketPhone = (value: unknown) => {
  const digits = clean(value).replace(/\D/g, '')
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
}
export type ShiprocketPickupPayload = {
  pickup_location: string; name: string; email: string; phone: string; address: string;
  address_2: string; city: string; state: string; country: string; pin_code: string
  lat?: number; long?: number
}
/** Private idempotency identity. Never sent as a warehouse's visible name. */
export const shiprocketWarehouseReference = (seller: string, warehouse: string, payload: ShiprocketPickupPayload) =>
  `WH${createHash('sha256').update(JSON.stringify([seller, warehouse, payload])).digest('hex').slice(0, 40)}`

/** Account-wide carrier namespace; never replace the seller's saved/display name. */
export const isolatedShiprocketPickup = (seller: string, warehouse: string, payload: ShiprocketPickupPayload): ShiprocketPickupPayload => ({
  ...payload,
  pickup_location: `CM-${createHash('sha256').update(JSON.stringify(['warehouse-v3', seller, warehouse, payload])).digest('hex').slice(0, 32)}`,
})

/** Complete genuine postal address for unnumbered streets/localities. Never
 * invent a premise number or treat the PIN as one. The structured fields remain.
 * Keep the saved PIN in line 1 when the carrier's 80-character split is needed. */
export function postalShiprocketPickup(payload: ShiprocketPickupPayload, legacySplit = false): ShiprocketPickupPayload {
  if (/[0-9]/.test(payload.address)) return payload
  const full = [payload.address + payload.address_2, payload.city, payload.state, payload.pin_code].map(clean).filter(Boolean).join(', ')
  const chars = Array.from(full)
  if (chars.length <= 80) return { ...payload, address: full, address_2: '' }
  const withoutPin = Array.from(full.slice(0, -(payload.pin_code.length + 2)))
  // Optional line 2 must be blank or at least ten characters. Do not pad it:
  // move more of the actual address there, preferably at a word boundary.
  if (legacySplit) {
    const first = 80 - payload.pin_code.length - 2
    return { ...payload, address: `${withoutPin.slice(0, first).join('')}, ${payload.pin_code}`, address_2: withoutPin.slice(first).join('') }
  }
  let first = Math.min(80 - payload.pin_code.length - 2, withoutPin.length - 11)
  const boundary = withoutPin.slice(0, first + 1).join('').lastIndexOf(' ')
  if (boundary >= 10) first = Array.from(withoutPin.slice(0, first + 1).join('').slice(0, boundary)).length
  return { ...payload, address: `${withoutPin.slice(0, first).join('')}, ${payload.pin_code}`, address_2: withoutPin.slice(first).join('') }
}

/** Only real address/contact data; never pad short streets or invent a seller email. */
export function buildShiprocketWarehousePayload(seller: string, warehouse: string, row: any, ownerEmail: string, legacy = false): ShiprocketPickupPayload {
  const seen = new Set<string>()
  const street = [row.addressLine1 ?? row.address, row.addressLine2 ?? row.address_2, row.landmark]
    .map(clean).filter(part => {
      if (!part || seen.has(part.toLowerCase())) return false
      seen.add(part.toLowerCase()); return true
    }).join(', ')
  const chars = Array.from(street)
  // Keep an explicitly supplied premise identifier in address line 1, even when
  // the seller entered it at the end of a long street. Move real text only.
  const premise = street.match(/\b(?:house|flat|shop|plot|road|building|door)\s*(?:(?:no\.?|number|#)\s*)?[\p{L}-]*\d[\p{L}\d\/-]*/iu)
  const movePremise = !/[0-9]/.test(chars.slice(0, 80).join('')) && premise && !/\d{7}/.test(premise[0]) && (premise.index || 0) >= 80
  const carrierStreet = movePremise ? `${premise[0]}, ${street.slice(0, premise.index)}${street.slice((premise.index || 0) + premise[0].length)}`.trim() : street
  const carrierChars = Array.from(carrierStreet)
  const firstLineLength = carrierChars.length > 80 && carrierChars.length < 91 ? carrierChars.length - 11 : 80
  const nickname = clean(row.addressNickname || row.warehouse_name)
  const suppliedName = clean(row.contactName ?? row.name ?? row.warehouse_name)
  const payload = {
    // A saved phone number is not a shipper name. The actual saved warehouse/business
    // name is a truthful fallback; do not invent a person or change the local record.
    name: !legacy && !/\p{L}/u.test(suppliedName) && /\p{L}/u.test(nickname) ? nickname : suppliedName,
    email: clean(row.contactEmail || row.email || ownerEmail).toLowerCase(),
    phone: shiprocketPhone(row.contactPhone ?? row.phone),
    address: carrierChars.slice(0, firstLineLength).join(''), address_2: carrierChars.slice(firstLineLength).join(''),
    city: clean(row.city), state: clean(row.state), country: 'India', pin_code: clean(row.pincode),
  }
  const invalid = [
    !payload.name && 'name', !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) && 'email',
    !/^[6-9]\d{9}$/.test(payload.phone) && 'phone', chars.length < 3 && 'address',
    !payload.city && 'city', !payload.state && 'state', !/^[1-9]\d{5}$/.test(payload.pin_code) && 'pin_code',
    !['', 'india', 'in', 'ind'].includes(clean(row.country).toLowerCase()) && 'country',
  ].filter(Boolean)
  if (invalid.length) throw new ShiprocketError(`Warehouse needs valid fields: ${invalid.join(', ')}.`, 422)
  // Historic references remain resolvable for existing booked shipments/fallbacks.
  // Legacy identity must stay byte-for-byte compatible with the old line split.
  const legacyPayload = { ...payload, address: chars.slice(0, 80).join(''), address_2: chars.slice(80).join('') }
  const hash = createHash('sha256').update(JSON.stringify([seller, warehouse, legacyPayload])).digest('hex')
  if (legacy) return { pickup_location: `CM${hash.slice(0, 30)}`, ...legacyPayload }
  if (!nickname) throw new ShiprocketError('A real warehouse name is required.', 422)
  // Long real display names remain intact locally; use the carrier namespace
  // instead of truncating names or rejecting otherwise valid warehouses.
  const result: ShiprocketPickupPayload = { pickup_location: nickname, ...payload }
  // Use only the supplied coordinate pair; never fabricate a map pin from the pincode.
  const lat = Number(row.latitude), long = Number(row.longitude)
  if (row.latitude != null && row.longitude != null && Number.isFinite(lat) && Number.isFinite(long) && lat !== 0 && long !== 0 && Math.abs(lat) <= 90 && Math.abs(long) <= 180) {
    result.lat = lat; result.long = long
  }
  return Array.from(nickname).length > 36 ? isolatedShiprocketPickup(seller, warehouse, result) : result
}

export function shiprocketPickupRows(result: any): any[] {
  if (!Array.isArray(result?.data?.shipping_address)) throw new ShiprocketError('Shiprocket returned an invalid pickup location list.', 502)
  return result.data.shipping_address
}

export function matchShiprocketPickup(payload: ShiprocketPickupPayload, remote: any): boolean {
  const same = (a: unknown, b: unknown) => clean(a).toLowerCase() === clean(b).toLowerCase()
  return remote?.pickup_location === payload.pickup_location && Number.isSafeInteger(Number(remote.id)) && Number(remote.id) > 0 &&
    same(payload.name, remote.name) && same(payload.email, remote.email) && payload.phone === shiprocketPhone(remote.phone) &&
    same(payload.address, remote.address) && same(payload.address_2, remote.address_2) && same(payload.city, remote.city) &&
    same(payload.state, remote.state) && same(payload.country, remote.country) && payload.pin_code === clean(remote.pin_code) &&
    (payload.lat == null || (remote.lat != null && remote.long != null && Math.abs(payload.lat - Number(remote.lat)) < 0.00001 && Math.abs(payload.long! - Number(remote.long)) < 0.00001))
}

/** Accept only an exact saved street or its deterministic complete-postal form. */
export function matchedShiprocketPickupVersion(payload: ShiprocketPickupPayload, remote: any): ShiprocketPickupPayload | undefined {
  const base = { ...payload, pickup_location: remote.pickup_location }
  if (matchShiprocketPickup(base, remote)) return base
  const street = Array.from(base.address + base.address_2)
  const oldStreet = { ...base, address: street.slice(0, 80).join(''), address_2: street.slice(80).join('') }
  if (matchShiprocketPickup(oldStreet, remote)) return oldStreet
  const postal = postalShiprocketPickup(base)
  if (matchShiprocketPickup(postal, remote)) return postal
  const oldPostal = postalShiprocketPickup(base, true)
  return matchShiprocketPickup(oldPostal, remote) ? oldPostal : undefined
}

export function confirmedShiprocketPickup(payload: ShiprocketPickupPayload, result: any) {
  const id = Number(result?.pickup_id || result?.address?.id)
  const code = result?.address?.pickup_code || result?.address?.pickup_location
  if (result?.success !== true || !Number.isSafeInteger(id) || id <= 0 || code !== payload.pickup_location) {
    throw new ShiprocketError('Shiprocket pickup registration was not confirmed. Reconciliation is required before retrying.', 502, true)
  }
  return { remote_id: String(id), pickup_location: payload.pickup_location }
}
