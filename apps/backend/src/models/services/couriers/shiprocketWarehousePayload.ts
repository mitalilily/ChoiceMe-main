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

/** Only real address/contact data; never pad short streets or invent a seller email. */
export function buildShiprocketWarehousePayload(seller: string, warehouse: string, row: any, ownerEmail: string, legacy = false): ShiprocketPickupPayload {
  const seen = new Set<string>()
  const street = [row.addressLine1 ?? row.address, row.addressLine2 ?? row.address_2, row.landmark]
    .map(clean).filter(part => {
      if (!part || seen.has(part.toLowerCase())) return false
      seen.add(part.toLowerCase()); return true
    }).join(', ')
  const chars = Array.from(street)
  const nickname = clean(row.addressNickname || row.warehouse_name)
  const suppliedName = clean(row.contactName ?? row.name ?? row.warehouse_name)
  const payload = {
    // A saved phone number is not a shipper name. The actual saved warehouse/business
    // name is a truthful fallback; do not invent a person or change the local record.
    name: !legacy && !/\p{L}/u.test(suppliedName) && /\p{L}/u.test(nickname) ? nickname : suppliedName,
    email: clean(row.contactEmail || row.email || ownerEmail).toLowerCase(),
    phone: shiprocketPhone(row.contactPhone ?? row.phone),
    address: chars.slice(0, 80).join(''), address_2: chars.slice(80).join(''),
    city: clean(row.city), state: clean(row.state), country: 'India', pin_code: clean(row.pincode),
  }
  const invalid = [
    !payload.name && 'name', !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) && 'email',
    !/^[6-9]\d{9}$/.test(payload.phone) && 'phone', chars.length < 10 && 'address',
    !payload.city && 'city', !payload.state && 'state', !/^[1-9]\d{5}$/.test(payload.pin_code) && 'pin_code',
    !['', 'india', 'in', 'ind'].includes(clean(row.country).toLowerCase()) && 'country',
  ].filter(Boolean)
  if (invalid.length) throw new ShiprocketError(`Warehouse needs valid fields: ${invalid.join(', ')}.`, 422)
  // Historic references remain resolvable for existing booked shipments/fallbacks.
  const hash = createHash('sha256').update(JSON.stringify([seller, warehouse, payload])).digest('hex')
  if (legacy) return { pickup_location: `CM${hash.slice(0, 30)}`, ...payload }
  if (!nickname || Array.from(nickname).length > 36) throw new ShiprocketError('A real warehouse name of 1–36 characters is required. No generated suffix will be added.', 422)
  const result: ShiprocketPickupPayload = { pickup_location: nickname, ...payload }
  // Use only the supplied coordinate pair; never fabricate a map pin from the pincode.
  const lat = Number(row.latitude), long = Number(row.longitude)
  if (row.latitude != null && row.longitude != null && Number.isFinite(lat) && Number.isFinite(long) && lat !== 0 && long !== 0 && Math.abs(lat) <= 90 && Math.abs(long) <= 180) {
    result.lat = lat; result.long = long
  }
  return result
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

export function confirmedShiprocketPickup(payload: ShiprocketPickupPayload, result: any) {
  const id = Number(result?.pickup_id || result?.address?.id)
  const code = result?.address?.pickup_code || result?.address?.pickup_location
  if (result?.success !== true || !Number.isSafeInteger(id) || id <= 0 || code !== payload.pickup_location) {
    throw new ShiprocketError('Shiprocket pickup registration was not confirmed. Reconciliation is required before retrying.', 502, true)
  }
  return { remote_id: String(id), pickup_location: payload.pickup_location }
}
