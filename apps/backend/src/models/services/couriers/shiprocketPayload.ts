import { createHash } from 'crypto'
import { ShiprocketError } from './shiprocketApi.service'
export const shiprocketReference = (seller: string, order: string) => `CM${createHash('sha256').update(`${seller}:${order}`).digest('hex').slice(0,40)}`
export const shiprocketKg = (grams: unknown) => {
  const value = Number(grams) / 1000
  if (!Number.isFinite(value) || value <= 0) throw new ShiprocketError('A positive parcel weight in grams is required.', 400)
  return value
}
const required = (value: any, name: string) => { if (value == null || !String(value).trim()) throw new ShiprocketError(`${name} is required.`, 400); return String(value).trim() }
const pin = (value: any) => { const text = required(value, 'Pincode'); if (!/^[1-9]\d{5}$/.test(text)) throw new ShiprocketError('Invalid domestic pincode.',400); return text }
export function buildShiprocketPayload(params: any, seller: string, email: string, pickupLocation: string, reverse = false): Record<string, any> {
  const buyer = params.consignee || {}, pickup = params.pickup || {}
  const address = (item: any, prefix: string) => ({
    [`${prefix}_customer_name`]: required(item.name || item.warehouse_name, 'Contact name'),
    [`${prefix}_last_name`]: '', [`${prefix}_address`]: required(item.address, 'Address'),
    [`${prefix}_city`]: required(item.city, 'City'), [`${prefix}_state`]: required(item.state, 'State'),
    [`${prefix}_country`]: 'India', [`${prefix}_pincode`]: pin(item.pincode),
    [`${prefix}_email`]: item.email || email, [`${prefix}_phone`]: required(item.phone, 'Contact phone'),
  })
  const products = (params.order_items || []).map((item: any, i: number) => ({
    name: required(item.name || item.productName, 'Product name'), sku: String(item.sku || `ITEM-${i+1}`),
    units: Number(item.qty ?? item.quantity ?? item.units ?? 1), selling_price: Number(item.price ?? item.selling_price ?? 0),
    hsn: String(item.hsnCode || item.hsn || ''), discount: Number(item.discount || 0), tax: Number(item.tax || 0),
  }))
  if (!products.length || products.some((p: any) => !Number.isInteger(p.units) || p.units < 1 || !Number.isFinite(p.selling_price) || p.selling_price < 0)) throw new ShiprocketError('Valid products and quantities are required.',400)
  for (const key of ['package_length','package_breadth','package_height']) if (!(Number(params[key]) > 0)) throw new ShiprocketError('Positive parcel dimensions are required.',400)
  const amount = Number(params.order_amount)
  if (!(amount > 0)) throw new ShiprocketError('A positive order value is required.',400)
  const orderDate = new Date(params.order_date || new Date().toISOString().slice(0,10))
  if (!Number.isFinite(orderDate.getTime())) throw new ShiprocketError('A valid order date is required.',400)
  return {
    order_id: shiprocketReference(seller, required(params.order_number, 'Order number')),
    order_date: orderDate.toISOString().replace('T',' ').slice(0,19),
    ...(reverse ? { ...address(pickup,'pickup'), ...address(buyer,'shipping') } : { ...address(buyer,'billing'), shipping_is_billing: true, pickup_location: pickupLocation }),
    order_items: products, payment_method: !reverse && params.payment_type === 'cod' ? 'COD' : 'Prepaid',
    sub_total: amount, length: Number(params.package_length), breadth: Number(params.package_breadth), height: Number(params.package_height),
    weight: shiprocketKg(params.package_weight),
  }
}
export function normalizeShiprocketTracking(raw: any) {
  const data = raw?.tracking_data || raw
  const shipment = data?.shipment_track?.[0] || {}
  // Only documented/observed status IDs; unknown states never invent delivery/refund events.
  const statusMap: Record<string,string> = { '6':'in_transit','7':'delivered','8':'cancelled','9':'rto_initiated','10':'rto_delivered','17':'out_for_delivery','18':'in_transit','19':'pickup_initiated','38':'in_transit','42':'in_transit' }
  const labels: Record<string,string> = { delivered:'delivered', cancelled:'cancelled', canceled:'cancelled', 'in transit':'in_transit', shipped:'in_transit', 'picked up':'in_transit', 'out for delivery':'out_for_delivery', 'out for pickup':'pickup_initiated', 'rto delivered':'rto_delivered', 'rto initiated':'rto_initiated', lost:'lost', 'undelivered':'ndr' }
  return { status: labels[String(shipment.current_status||'').toLowerCase()] || statusMap[String(shipment.shipment_status || data?.shipment_status)] || undefined,
    courier_name: shipment.courier_name || 'Shiprocket', edd: data?.etd || shipment.edd || null,
    history: (data?.shipment_track_activities || []).map((event: any) => ({ status_code: String(event['sr-status'] || event.status || ''), location: String(event.location || ''), event_time: String(event.date || ''), message: String(event.activity || event['sr-status-label'] || '') })).sort((a:any,b:any)=>(Date.parse(b.event_time)||0)-(Date.parse(a.event_time)||0)), raw }
}
