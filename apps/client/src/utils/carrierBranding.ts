/** Public branding only. Never use these names as provider keys or courier IDs. */
export const stripCarrierBrand = (value: unknown) =>
  String(value ?? '').replace(/\(\s*shiprocket\s*\)/gi, '').replace(/\bshiprocket\b/gi, '').replace(/\s+/g, ' ').trim()

export const isIndiaPostCourier = (courier: any) => {
  const name = typeof courier === 'string' ? courier : courier?.displayName || courier?.courier_name || courier?.courier_partner || courier?.name || ''
  return /india\s*post/i.test(String(name))
}

export const publicCourierName = (courier: any, fallback = 'Courier') => {
  const item = typeof courier === 'string' ? { name: courier } : courier || {}
  const provider = String(item.serviceProvider || item.service_provider || item.integration_type || item.provider || '').toLowerCase()
  const id = Number(item.courier_id ?? item.courierId ?? item.id)
  const raw = item.displayName || item.courier_name || item.courier_partner || item.name || ''
  const name = stripCarrierBrand(raw)
  const business = /india\s*post.*(?:business.*(?:2[._]0|2\.0)|business$)/i.test(name)
  if ((provider === 'shiprocket' && id === 15143) || business) return 'INDIAPOST BUSINESS'
  return name || (provider === 'shiprocket' ? 'Courier' : stripCarrierBrand(fallback)) || 'Courier'
}
