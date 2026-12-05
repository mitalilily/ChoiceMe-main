import { randomUUID } from 'crypto'
import { SHADOWFAX_COURIER_ID } from './couriers/shadowfax.service'
import { and, asc, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm'
import { ShippingRateFilters } from '../../controllers/admin/courier.controller'
import { db } from '../client'
import { couriers } from '../schema/couriers'
import { courierSummary } from '../schema/courierSummary'
import { plans } from '../schema/plans'
import { shippingRates } from '../schema/shippingRates'
import { userPlans } from '../schema/userPlans'
import { zones } from '../schema/zones'
import {
  VISIBLE_SERVICE_PROVIDERS,
  isVisibleServiceProvider,
  normalizeServiceProviderKey,
  visibleServiceProviderList,
} from '../../utils/courierProviders'
import {
  DELHIVERY_COURIER_IDS,
  DELIVERY_ONE_ALLOWED_COURIER_IDS,
} from '../../utils/delhiveryCourier'
import {
  fetchShippingRateCodSlabs,
  fetchShippingRateSlabs,
  normalizeB2CShippingMode,
  normalizeB2CServiceProvider,
  normaliseCodSlabs,
  normaliseRateCardSlabs,
  replaceShippingRateCodSlabs,
  replaceShippingRateSlabs,
  validateCodSlabs,
  validateRateCardSlabs,
  type CodSlabInput,
  type RateCardSlabInput,
} from './b2cRateCard.service'

// =========================
// 🔷 Types
// =========================
export interface CourierFilters {
  name?: string
  masterCompany?: string
  podAvailable?: string // "yes" | "no" | ""
  realtimeTracking?: string
  isHyperlocal?: boolean
}

export interface GetAllCouriersPaginatedParams {
  limit: number
  offset: number
  filters?: CourierFilters
  sortBy?: 'latest' | 'oldest' | 'az' | 'za'
}

// =========================
// 🛠 Helper: Where Clause
// =========================

export interface CourierFilters {
  name?: string
}

export const buildCourierWhereClause = (filters: CourierFilters = {}) => {
  const conditions = [
    eq(couriers.isEnabled, true),
    inArray(couriers.serviceProvider, [...VISIBLE_SERVICE_PROVIDERS]),
    or(eq(couriers.serviceProvider, 'shiprocket'), inArray(couriers.id, [...DELIVERY_ONE_ALLOWED_COURIER_IDS, SHADOWFAX_COURIER_ID]))!,
  ]

  if (filters.name) {
    conditions.push(ilike(couriers.name, `%${filters.name}%`))
  }

  return and(...conditions)
}
// =========================
// 🛠 Helper: Sort
// =========================
export const getSortClause = (sortBy?: GetAllCouriersPaginatedParams['sortBy']) => {
  switch (sortBy) {
    case 'az':
      return asc(couriers.name) // A → Z
    case 'za':
      return desc(couriers.name) // Z → A
    default:
      return asc(couriers.id) // fallback to ID
  }
}

type ShippingRateJoinRow = {
  rate: typeof shippingRates.$inferSelect
  zone: typeof zones.$inferSelect | null
}

const toTimestamp = (value: unknown) => {
  if (value instanceof Date) return value.getTime()
  if (value === undefined || value === null || value === '') return 0
  const parsed = new Date(String(value)).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}

const getShippingRateDedupeKey = (rate: typeof shippingRates.$inferSelect) =>
  [
    rate.plan_id,
    rate.business_type,
    rate.zone_id,
    rate.type,
    rate.courier_id,
    normalizeB2CServiceProvider(rate.service_provider),
    normalizeB2CShippingMode(rate.mode),
  ].join('|')

const pickLatestShippingRateRows = (rows: ShippingRateJoinRow[]) => {
  const latestRows = new Map<string, ShippingRateJoinRow>()

  for (const row of rows) {
    const key = getShippingRateDedupeKey(row.rate)
    const current = latestRows.get(key)
    if (!current) {
      latestRows.set(key, row)
      continue
    }

    const rowTime = Math.max(toTimestamp(row.rate.last_updated), toTimestamp(row.rate.created_at))
    const currentTime = Math.max(
      toTimestamp(current.rate.last_updated),
      toTimestamp(current.rate.created_at),
    )
    if (rowTime >= currentTime) {
      latestRows.set(key, row)
    }
  }

  return Array.from(latestRows.values())
}

const normalizeZoneLookupKey = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toLowerCase()

const getDeliveryOneFilterScopeFromCourierName = (value: unknown) => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')

  if (!normalized) return ''
  if (normalized.includes('surface') || normalized.includes('ground')) return 'surface'
  if (normalized.includes('express') || normalized.includes('air')) return 'air'
  if (['deliveryone', 'delivery1', 'delhiveryone', 'delhivery'].includes(normalized)) {
    return 'all'
  }
  return ''
}

const getZonePayloadKeys = (zone: Pick<typeof zones.$inferSelect, 'id' | 'code' | 'name'>) =>
  [
    zone.id,
    zone.code,
    zone.name,
    zone.code && zone.name ? `${zone.code} - ${zone.name}` : '',
    zone.code && zone.name ? `${zone.name} (${zone.code})` : '',
  ].filter((key): key is string => Boolean(String(key || '').trim()))

const getZonePayloadEntry = <T>(
  payload: Record<string, T> | null | undefined,
  zone: Pick<typeof zones.$inferSelect, 'id' | 'code' | 'name'>,
) => {
  if (!payload) return undefined

  for (const key of getZonePayloadKeys(zone)) {
    if (payload[key] !== undefined) return payload[key]
  }

  return undefined
}

const providerNameMatchesCourierName = (serviceProvider: unknown, courierName: unknown) => {
  const provider = normalizeB2CServiceProvider(serviceProvider)
  const name = String(courierName ?? '').trim().toLowerCase()
  const compactName = name.replace(/[\s_-]+/g, '')
  if (!provider || !name) return false
  if (provider === 'deliveryone' || provider === 'delhivery') {
    return (
      compactName.includes('deliveryone') ||
      compactName.includes('delhiveryone') ||
      compactName.includes('delhivery') ||
      compactName.includes('dehlivery') ||
      compactName.includes('delhiverysurface') ||
      compactName.includes('delhiveryexpress')
    )
  }
  return name.includes(provider)
}

const resolveCourierServiceProvider = async (
  courierId: number | string,
  courierName?: string | null,
  providedServiceProvider?: string | null,
) => {
  const normalizedProvided = normalizeB2CServiceProvider(providedServiceProvider) || null
  if (normalizedProvided) return normalizedProvided

  const matchingCouriers = await db
    .select({
      name: couriers.name,
      serviceProvider: couriers.serviceProvider,
    })
    .from(couriers)
    .where(eq(couriers.id, Number(courierId)))

  const normalizedCourierName = String(courierName || '').trim().toLowerCase()
  const exactNameMatch = matchingCouriers.find(
    (courier) => courier.name?.trim().toLowerCase() === normalizedCourierName,
  )
  const providerNameMatch = matchingCouriers.find((courier) =>
    providerNameMatchesCourierName(courier.serviceProvider, courierName),
  )
  const onlyMatch = matchingCouriers.length === 1 ? matchingCouriers[0] : null
  const resolved = exactNameMatch || providerNameMatch || onlyMatch

  return normalizeB2CServiceProvider(resolved?.serviceProvider) || null
}

const buildZoneLookup = (zoneRows: Pick<typeof zones.$inferSelect, 'id' | 'code' | 'name'>[]) => {
  const lookup = new Map<string, Pick<typeof zones.$inferSelect, 'id' | 'code' | 'name'>>()

  for (const zone of zoneRows) {
    for (const key of getZonePayloadKeys(zone)) {
      const normalizedKey = normalizeZoneLookupKey(key)
      if (normalizedKey && !lookup.has(normalizedKey)) {
        lookup.set(normalizedKey, zone)
      }
    }
  }

  return lookup
}

// =========================
// 📦 Get Paginated Couriers
// =========================
export const getAllCouriersPaginated = async ({
  limit,
  offset,
  filters,
  sortBy,
}: GetAllCouriersPaginatedParams) => {
  const whereClause = buildCourierWhereClause(filters)

  return await db
    .select()
    .from(couriers)
    .where(whereClause)
    .orderBy(getSortClause(sortBy))
    .limit(limit)
    .offset(offset)
}

// =========================
// 📊 Get Courier Count (with Filters)
// =========================
export const getCourierCount = async (filters: CourierFilters = {}) => {
  const whereClause = buildCourierWhereClause(filters)

  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(couriers)
    .where(whereClause)

  return Number(result?.count ?? 0)
}

// =========================
// 🔍 Get Courier by ID
// =========================
export const getCourierById = async (id: number) => {
  const [courier] = await db
    .select()
    .from(couriers)
    .where(
      and(
        eq(couriers.id, id),
        eq(couriers.isEnabled, true),
        inArray(couriers.serviceProvider, [...VISIBLE_SERVICE_PROVIDERS]),
        or(eq(couriers.serviceProvider, 'shiprocket'), inArray(couriers.id, [...DELIVERY_ONE_ALLOWED_COURIER_IDS, SHADOWFAX_COURIER_ID]))!,
      ),
    )

  return courier
}

// =========================
// 📋 Get Summary Stats
// =========================
export const getCourierSummary = async () => {
  const [summary] = await db.select().from(courierSummary).where(eq(courierSummary.id, 1))

  return summary
}

export const getShippingRates = async (filters: ShippingRateFilters = {}, options: { includeInactive?: boolean } = {}) => {
  const conditions: any[] = []
  const normalizedModeFilter = normalizeB2CShippingMode(filters.mode)
  const zoneFilter = Array.isArray(filters.zone)
    ? filters.zone.map((value) => String(value || '').trim()).filter(Boolean)
    : []

  if (filters.courier_name?.length) {
    const courierNameConditions: any[] = [inArray(shippingRates.courier_name, filters.courier_name)]
    const requestedDeliveryOneScopes = new Set(
      filters.courier_name.map(getDeliveryOneFilterScopeFromCourierName).filter(Boolean),
    )

    if (requestedDeliveryOneScopes.has('all')) {
      courierNameConditions.push(inArray(shippingRates.courier_id, DELIVERY_ONE_ALLOWED_COURIER_IDS))
    } else {
      if (requestedDeliveryOneScopes.has('surface')) {
        courierNameConditions.push(eq(shippingRates.courier_id, DELHIVERY_COURIER_IDS.SURFACE))
      }

      if (requestedDeliveryOneScopes.has('air')) {
        courierNameConditions.push(eq(shippingRates.courier_id, DELHIVERY_COURIER_IDS.EXPRESS))
      }
    }

    conditions.push(or(...courierNameConditions)!)
  }

  if (filters.min_weight !== undefined && filters.business_type !== 'b2c') {
    conditions.push(gte(shippingRates.min_weight, filters.min_weight.toString()))
  }

  if (filters.plan_id) {
    conditions.push(eq(shippingRates.plan_id, filters.plan_id))
  }

  if (filters.business_type) {
    conditions.push(eq(shippingRates.business_type, filters.business_type))
  }

  if (zoneFilter.length > 0) {
    conditions.push(
      or(
        inArray(zones.id, zoneFilter),
        inArray(zones.code, zoneFilter),
        inArray(zones.name, zoneFilter),
      ),
    )
  }

  // Fetch all rates matching filters - explicitly select service_provider
  const rawResults = await db
    .select({
      rate: shippingRates,
      zone: zones,
    })
    .from(shippingRates)
    .leftJoin(
      couriers,
      and(
        eq(couriers.id, shippingRates.courier_id),
        sql`lower(trim(${couriers.serviceProvider})) = lower(trim(coalesce(${shippingRates.service_provider}, '')))`,
      ),
    )
    .leftJoin(zones, eq(zones.id, shippingRates.zone_id))
    .where(
      and(
        ...conditions,
        or(eq(shippingRates.service_provider, 'shiprocket'), inArray(shippingRates.courier_id, [...DELIVERY_ONE_ALLOWED_COURIER_IDS, SHADOWFAX_COURIER_ID]))!,
        inArray(sql`lower(trim(coalesce(${shippingRates.service_provider}, '')))`, [
          ...VISIBLE_SERVICE_PROVIDERS,
        ]),
        options.includeInactive ? sql`true` : or(eq(couriers.isEnabled, true), sql`${couriers.id} is null`)!,
      ),
    )
    .orderBy(desc(shippingRates.last_updated), desc(shippingRates.created_at))
  const modeFilteredResults = normalizedModeFilter
    ? rawResults.filter((row) => normalizeB2CShippingMode(row.rate.mode) === normalizedModeFilter)
    : rawResults
  const filteredResults = pickLatestShippingRateRows(modeFilteredResults)

  const filteredRateIds = filteredResults.map((row) => row.rate.id)
  const [slabs, codSlabs] = await Promise.all([
    fetchShippingRateSlabs(filteredRateIds),
    fetchShippingRateCodSlabs(filteredRateIds),
  ])
  const slabMap = new Map<string, any[]>()
  const codSlabMap = new Map<string, any[]>()
  for (const slab of slabs) {
    const list = slabMap.get(slab.shipping_rate_id) || []
    list.push({
      id: slab.id,
      weight_from: Number(slab.weight_from),
      weight_to: slab.weight_to === null ? null : Number(slab.weight_to),
      rate: Number(slab.rate),
      extra_rate: slab.extra_rate === null ? null : Number(slab.extra_rate),
      extra_weight_unit:
        slab.extra_weight_unit === null ? null : Number(slab.extra_weight_unit),
    })
    slabMap.set(slab.shipping_rate_id, list)
  }
  for (const slab of codSlabs) {
    const list = codSlabMap.get(slab.shipping_rate_id) || []
    list.push({
      id: slab.id,
      amount_from: Number(slab.amount_from),
      amount_to: slab.amount_to === null ? null : Number(slab.amount_to),
      charge_type: slab.charge_type,
      charge_value: Number(slab.charge_value),
    })
    codSlabMap.set(slab.shipping_rate_id, list)
  }

  const grouped: Record<string, any> = {}

  // Fetch only zones for the requested business type so B2C rate cards do not show B2B zones.
  const allZones =
    filters.business_type === 'b2c'
      ? await db
          .select()
          .from(zones)
          .where(sql`lower(trim(${zones.business_type})) = 'b2c'`)
      : filters.business_type === 'b2b'
        ? await db
            .select()
            .from(zones)
            .where(sql`lower(trim(${zones.business_type})) = 'b2b'`)
        : await db.select().from(zones)

  for (const row of filteredResults) {
    const businessType = row.rate.business_type

    const key = businessType === 'b2b' ? getB2BGroupKey(row.rate) : getB2CGroupKey(row.rate)

    if (!grouped[key]) {
      // Initialize rates object
      let rates: Record<string, any> = {}

      if (businessType === 'b2c') {
        // B2C → initialize all zones
        for (const z of allZones) {
          rates[z.id] = {}
        }
      } else {
        // B2B → only zones associated with the courier
        rates = {} // will populate as we iterate rawResults
      }

      // Explicitly extract service_provider - handle both snake_case and camelCase
      const serviceProvider = normalizeB2CServiceProvider(
        row.rate.service_provider || (row.rate as any).serviceProvider || null,
      )

      grouped[key] = {
        ...row.rate,
        mode: normalizeB2CShippingMode(row.rate.mode),
        service_provider: serviceProvider, // Always include service_provider
        rates,
        zone_slabs: {},
        cod_slabs: businessType === 'b2c' ? codSlabMap.get(row.rate.id) || [] : [],
      }

      // Debug log for first item
      if (!grouped[key].service_provider) {
        console.log(
          `[getShippingRates] service_provider is null for courier: ${row.rate.courier_name}, available fields:`,
          Object.keys(row.rate),
        )
      }
    }

    if (row.zone) {
      const zoneKey = row.zone.id
      grouped[key].rates[zoneKey] = grouped[key].rates[zoneKey] || {}
      grouped[key].rates[zoneKey][row.rate.type] = row.rate.rate.toString()

      if (businessType === 'b2c') {
        grouped[key].zone_slabs[zoneKey] = grouped[key].zone_slabs[zoneKey] || {}
        grouped[key].zone_slabs[zoneKey][row.rate.type] = slabMap.get(row.rate.id) || []
        if (!grouped[key].cod_slabs?.length && codSlabMap.get(row.rate.id)?.length) {
          grouped[key].cod_slabs = codSlabMap.get(row.rate.id)
        }
      }
    }
  }

  let result = Object.values(grouped)

  // Debug: Log first result to verify service_provider is included
  if (result.length > 0) {
    console.log(`[getShippingRates] Returning ${result.length} grouped rates`)
    console.log(`[getShippingRates] First rate service_provider:`, result[0]?.service_provider)
    console.log(`[getShippingRates] First rate keys:`, Object.keys(result[0] || {}))
  }

  return result
}

export const getUserShippingRates = async (
  userId: string,
  filters: Omit<ShippingRateFilters, 'plan_id'> = {},
) => {
  // 1. Find the user's active plan
  const userPlan = await db
    .select()
    .from(userPlans)
    .where(and(eq(userPlans.userId, userId), eq(userPlans.is_active, true)))
    .limit(1)

  const activePlanId = userPlan[0]?.plan_id
  let planId = activePlanId
  let basicPlanId: string | undefined

  if (!planId) {
    const [basicPlan] = await db
      .select({ id: plans.id })
      .from(plans)
      .where(sql`lower(${plans.name}) = 'basic'`)
      .limit(1)
    basicPlanId = basicPlan?.id
    planId = basicPlanId
  }

  if (!planId) {
    return []
  }

  // 2. Call existing getShippingRates with plan_id injected
  const rates = await getShippingRates({ ...filters, plan_id: planId })
  if (rates.length || !activePlanId) return rates

  const [basicPlan] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(sql`lower(${plans.name}) = 'basic'`)
    .limit(1)
  basicPlanId = basicPlan?.id

  if (!basicPlanId || basicPlanId === activePlanId) return rates

  return getShippingRates({ ...filters, plan_id: basicPlanId })
}

export interface ShippingRateUpdatePayload {
  mode?: string
  previous_mode?: string
  cod_charges?: string | number
  cod_percent?: string | number
  other_charges?: string | number
  min_weight?: string | number
  courier_name?: string
  service_provider?: string
  previous_service_provider?: string
  businessType?: 'b2b' | 'b2c'
  rates?: any
  zone_slabs?: Record<string, { forward?: RateCardSlabInput[]; rto?: RateCardSlabInput[] }>
  cod_slabs?: CodSlabInput[]
}

const toMoney = (v: any): string => {
  if (v === undefined || v === null || v === '') return '0'
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n.toFixed(2) : '0'
}

const toWeight = (v: any): string => {
  if (v === undefined || v === null || v === '') return '0.000'
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n.toFixed(3) : '0.000'
}

const getB2CGroupKey = (rate: any) =>
  `${rate.courier_id}_${rate.plan_id}_${normalizeB2CServiceProvider(rate.service_provider)}_${normalizeB2CShippingMode(rate.mode)}`

const getB2BGroupKey = (rate: any) =>
  `${rate.courier_id}_${rate.plan_id}_${normalizeB2CServiceProvider(rate.service_provider)}_${normalizeB2CShippingMode(rate.mode)}`

export const updateShippingRate = async (
  courierId: number,
  updates: ShippingRateUpdatePayload,
  planId: string,
) => {
  const {
    courier_name,
    mode,
    cod_charges,
    cod_percent,
    other_charges,
    min_weight,
    service_provider,
    previous_service_provider,
    businessType,
    rates,
    zone_slabs,
    cod_slabs,
    previous_mode,
  } = updates

  console.log('MODE!', mode)

  if (!planId || planId === 'undefined' || planId === 'true' || planId === 'false') {
    throw new Error('A valid plan ID is required to update a shipping rate')
  }

  if (!courierId || !Number.isFinite(Number(courierId))) {
    throw new Error('A valid courierId is required')
  }

  const existingDefaults = await db
    .select({
      courier_name: shippingRates.courier_name,
      service_provider: shippingRates.service_provider,
      business_type: shippingRates.business_type,
      mode: shippingRates.mode,
    })
    .from(shippingRates)
    .where(
      and(
        eq(shippingRates.courier_id, courierId),
        eq(shippingRates.plan_id, planId),
      ),
    )
    .orderBy(desc(shippingRates.last_updated), desc(shippingRates.created_at))
    .limit(1)

  const existingDefault = existingDefaults[0]
  const normalizedBusinessType = String(businessType || existingDefault?.business_type || '')
    .trim()
    .toLowerCase()
  if (normalizedBusinessType !== 'b2b' && normalizedBusinessType !== 'b2c') {
    throw new Error('businessType is required and must be either b2b or b2c')
  }

  let resolvedCourierName = String(courier_name || existingDefault?.courier_name || '').trim()
  if (!resolvedCourierName) {
    const [courier] = await db
      .select({ name: couriers.name })
      .from(couriers)
      .where(eq(couriers.id, Number(courierId)))
      .limit(1)
    resolvedCourierName = String(courier?.name || `Courier ${courierId}`).trim()
  }

  const providedOrExistingProvider = service_provider || existingDefault?.service_provider || ''

  const normalizedServiceProvider = await resolveCourierServiceProvider(
    courierId,
    resolvedCourierName,
    providedOrExistingProvider,
  )
  if (normalizedServiceProvider === 'shadowfax' && (Number(courierId) !== SHADOWFAX_COURIER_ID || normalizedBusinessType !== 'b2c')) {
    throw new Error('Shadowfax rate cards require courier ID 101 and B2C business type')
  }
  if (normalizedServiceProvider === 'shiprocket' && normalizedBusinessType !== 'b2c') throw new Error('Shiprocket catalog rate cards are B2C only. Use the international operator APIs for international shipments.')
  const previousServiceProvider =
    normalizeB2CServiceProvider(previous_service_provider) ||
    normalizeB2CServiceProvider(existingDefault?.service_provider) ||
    normalizedServiceProvider
  const shouldMatchLegacyBlankProvider =
    Boolean(normalizedServiceProvider) && !normalizeB2CServiceProvider(previous_service_provider)
  const normalizedMode = normalizeB2CShippingMode(mode || existingDefault?.mode)
  const previousMode = normalizeB2CShippingMode(previous_mode ?? existingDefault?.mode ?? mode)

      console.log(
        `[updateShippingRate] Saving service_provider from frontend: "${normalizedServiceProvider}" for courier_id: ${courierId}, courier_name: "${resolvedCourierName}"`,
      )

  const zoneKeys = Array.from(
    new Set([
      ...Object.keys(rates || {}).filter((z) => z !== 'cod' && z !== 'other'),
      ...Object.keys(zone_slabs || {}),
    ].map((key) => String(key || '').trim()).filter(Boolean)),
  )
  const shouldReplaceCodSlabs = normalizedBusinessType === 'b2c' && Array.isArray(cod_slabs)
  const explicitCodSlabs = shouldReplaceCodSlabs ? normaliseCodSlabs(cod_slabs || []) : []
  if (shouldReplaceCodSlabs) {
    validateCodSlabs(explicitCodSlabs)
  }

  if (zoneKeys.length > 0) {
    const zoneRows = await db
      .select({ id: zones.id, code: zones.code, name: zones.name })
      .from(zones)
      .where(sql`lower(trim(${zones.business_type})) = ${normalizedBusinessType}`)
    const zoneLookup = buildZoneLookup(zoneRows)
    const resolvedZones = zoneKeys
      .map((zoneKey) => ({
        zoneKey,
        zone: zoneLookup.get(normalizeZoneLookupKey(zoneKey)),
      }))
      .filter((entry): entry is { zoneKey: string; zone: typeof zoneRows[number] } =>
        Boolean(entry.zone),
      )

    for (const { zone: zn } of resolvedZones) {
      const zoneRate = (getZonePayloadEntry<Record<string, any>>(rates, zn) || {}) as Record<
        string,
        any
      >
      const zoneSlabs = (getZonePayloadEntry<{
        forward?: RateCardSlabInput[]
        rto?: RateCardSlabInput[]
      }>(zone_slabs, zn) || {}) as {
        forward?: RateCardSlabInput[]
        rto?: RateCardSlabInput[]
      }

      for (const type of ['forward', 'rto'] as const) {
        const value = zoneRate[type]
        const explicitSlabs = normaliseRateCardSlabs(zoneSlabs[type] || [])
        validateRateCardSlabs(explicitSlabs)
        const hasLegacyValue = value !== undefined && value !== null && value !== ''
        if (!hasLegacyValue && !explicitSlabs.length) continue

        const fallbackRate = explicitSlabs[0]?.rate ?? value
        const fallbackMinWeight =
          explicitSlabs[0]?.weight_from ?? min_weight ?? '0'
        const rateStr = toMoney(fallbackRate)

        const existingRows = await db
          .select({ id: shippingRates.id })
          .from(shippingRates)
          .where(
            and(
              eq(shippingRates.courier_id, courierId),
              eq(shippingRates.plan_id, planId),
              eq(shippingRates.business_type, normalizedBusinessType),
              eq(shippingRates.zone_id, zn.id),
              eq(shippingRates.type, type),
              eq(sql`LOWER(${shippingRates.mode})`, previousMode),
              previousServiceProvider
                ? shouldMatchLegacyBlankProvider
                  ? or(
                      eq(sql`LOWER(${shippingRates.service_provider})`, previousServiceProvider),
                      sql`trim(coalesce(${shippingRates.service_provider}, '')) = ''`,
                    )
                  : eq(sql`LOWER(${shippingRates.service_provider})`, previousServiceProvider)
                : sql`1=1`,
            ),
          )

        if (existingRows.length) {
          for (const existing of existingRows) {
          console.log(
            `[updateShippingRate] Updating existing rate ${existing.id} with service_provider: ${normalizedServiceProvider}`,
          )
          // Build update object - always include service_provider
          const updateData: any = {
            rate: rateStr,
            courier_id: courierId,
            courier_name: resolvedCourierName,
            last_updated: new Date(),
            min_weight: toWeight(fallbackMinWeight),
            cod_charges: cod_charges !== undefined ? toMoney(cod_charges) : undefined,
            cod_percent: cod_percent !== undefined ? toMoney(cod_percent) : undefined,
            other_charges: other_charges !== undefined ? toMoney(other_charges) : undefined,
            mode: normalizedMode, // keep mode in sync
          }
          // Always set service_provider (even if null)
          updateData.service_provider = normalizedServiceProvider
          console.log(
            `[updateShippingRate] Setting service_provider in update: "${updateData.service_provider}"`,
          )

          await db.update(shippingRates).set(updateData).where(eq(shippingRates.id, existing.id))
          if (normalizedBusinessType === 'b2c') {
            await replaceShippingRateSlabs(existing.id, explicitSlabs)
            if (shouldReplaceCodSlabs) {
              await replaceShippingRateCodSlabs(existing.id, explicitCodSlabs)
            }
          }
          console.log(`[updateShippingRate] ✅ Updated rate ${existing.id} successfully`)
          }
        } else {
          console.log(
            `[updateShippingRate] Inserting new rate with service_provider: ${normalizedServiceProvider}`,
          )
          const insertData = {
            id: randomUUID(),
            plan_id: planId,
            courier_id: courierId,
            courier_name: resolvedCourierName,
            service_provider: normalizedServiceProvider,
            mode: normalizedMode,
            business_type: normalizedBusinessType,
            min_weight: toWeight(fallbackMinWeight),
            zone_id: zn.id,
            type,
            rate: rateStr,
            cod_charges: cod_charges !== undefined ? toMoney(cod_charges) : undefined,
            cod_percent: cod_percent !== undefined ? toMoney(cod_percent) : undefined,
            other_charges: other_charges !== undefined ? toMoney(other_charges) : undefined,
            last_updated: new Date(),
          }
          console.log(
            `[updateShippingRate] Inserting with service_provider: "${insertData.service_provider}"`,
          )
          await db.insert(shippingRates).values(insertData)
          if (normalizedBusinessType === 'b2c') {
            await replaceShippingRateSlabs(insertData.id, explicitSlabs)
            if (shouldReplaceCodSlabs) {
              await replaceShippingRateCodSlabs(insertData.id, explicitCodSlabs)
            }
          }
          console.log(`[updateShippingRate] ✅ Inserted new rate successfully`)
        }
      }
    }
  }
  return { success: true }
}

interface RateInput {
  courier_id: string
  courier_name: string
  service_provider?: string
  plan_id: string
  mode: string
  business_type: 'b2b' | 'b2c'
  cod_charges?: number | null
  min_weight?: string
  cod_percent?: number | null
  other_charges?: number | null
  rates: { zone_id: string; type: 'forward' | 'rto'; rate: number }[]
  zone_slabs?: Record<string, { forward?: RateCardSlabInput[]; rto?: RateCardSlabInput[] }>
  cod_slabs?: CodSlabInput[]
}

export const upsertShippingRate = async (input: RateInput) => {
  // Fetch service_provider from couriers table, but use any provided value as fallback
  let finalServiceProvider: string | null = null
  const normalizedMode = normalizeB2CShippingMode(input.mode)

  // Check if service_provider is provided in input (for CSV imports that might have it)
  const providedServiceProvider = normalizeB2CServiceProvider((input as any).service_provider) || null

  if (input.courier_id && input.courier_name) {
    console.log(
      `[upsertShippingRate] Fetching service_provider for courier_id: ${input.courier_id}, courier_name: ${input.courier_name}, provided: "${providedServiceProvider}"`,
    )
    try {
      const matchingCouriers = await db
        .select({
          serviceProvider: couriers.serviceProvider,
          name: couriers.name,
        })
        .from(couriers)
        .where(
          and(
            eq(couriers.id, Number(input.courier_id)),
            providedServiceProvider
              ? eq(sql`LOWER(${couriers.serviceProvider})`, providedServiceProvider)
              : sql`1=1`,
          ),
        )

      console.log(`[upsertShippingRate] Found ${matchingCouriers.length} matching couriers`)

      // Try to match by courier_name as well if multiple couriers with same id exist
      const matchedCourier =
        matchingCouriers.find(
          (c) =>
            c.name === input.courier_name &&
            (!providedServiceProvider ||
              normalizeB2CServiceProvider(c.serviceProvider) === providedServiceProvider),
        ) || matchingCouriers[0]
      if (matchedCourier) {
        finalServiceProvider =
          normalizeB2CServiceProvider(matchedCourier.serviceProvider) || providedServiceProvider || null
        console.log(
          `[upsertShippingRate] ✅ Matched courier: ${matchedCourier.name}, service_provider: ${finalServiceProvider}`,
        )
      } else {
        console.warn(
          `[upsertShippingRate] ⚠️ No matching courier found for courier_id: ${input.courier_id}, courier_name: ${input.courier_name}. Using provided: "${providedServiceProvider}"`,
        )
        finalServiceProvider = providedServiceProvider
      }
    } catch (error) {
      console.error(`[upsertShippingRate] Error fetching courier:`, error)
      finalServiceProvider = providedServiceProvider
      if (!finalServiceProvider) {
        console.error(`[upsertShippingRate] ❌ No service_provider available`)
      }
    }
  } else {
    // If no courier_id, use provided value
    finalServiceProvider = providedServiceProvider
  }

  if (finalServiceProvider === 'shadowfax' && (Number(input.courier_id) !== SHADOWFAX_COURIER_ID || input.business_type !== 'b2c')) {
    throw new Error('Shadowfax supports courier 101 and B2C rate cards only')
  }
  if (finalServiceProvider === 'shiprocket' && input.business_type !== 'b2c') throw new Error('Shiprocket catalog rate cards are B2C only.')
  const shouldReplaceCodSlabs = input.business_type === 'b2c' && Array.isArray(input.cod_slabs)
  const explicitCodSlabs = shouldReplaceCodSlabs ? normaliseCodSlabs(input.cod_slabs || []) : []
  if (shouldReplaceCodSlabs) {
    validateCodSlabs(explicitCodSlabs)
  }

  const rateItemsByKey = new Map<string, RateInput['rates'][number]>()
  for (const rate of input.rates || []) {
    rateItemsByKey.set(`${rate.zone_id}_${rate.type}`, rate)
  }

  if (input.business_type === 'b2c' && input.zone_slabs) {
    for (const [zoneId, zoneSlabs] of Object.entries(input.zone_slabs)) {
      for (const type of ['forward', 'rto'] as const) {
        const key = `${zoneId}_${type}`
        if (rateItemsByKey.has(key)) continue

        const explicitSlabs = normaliseRateCardSlabs(zoneSlabs?.[type] || [])
        if (!explicitSlabs.length) continue

        rateItemsByKey.set(key, {
          zone_id: zoneId,
          type,
          rate: explicitSlabs[0].rate,
        })
      }
    }
  }

  for (const r of Array.from(rateItemsByKey.values())) {
    const explicitSlabs = normaliseRateCardSlabs(input.zone_slabs?.[r.zone_id]?.[r.type] || [])
    validateRateCardSlabs(explicitSlabs)
    const fallbackRate = explicitSlabs[0]?.rate ?? r.rate
    const fallbackMinWeight =
      explicitSlabs[0]?.weight_from ?? input?.min_weight ?? '0'
    const existing = await db
      .select()
      .from(shippingRates)
      .where(
        and(
          eq(shippingRates.courier_id, Number(input.courier_id)),
          eq(shippingRates.plan_id, input.plan_id),
          eq(shippingRates.business_type, input.business_type),
          eq(shippingRates.zone_id, r.zone_id),
          eq(shippingRates.type, r.type),
          eq(sql`LOWER(${shippingRates.mode})`, normalizedMode),
          finalServiceProvider
            ? eq(sql`LOWER(${shippingRates.service_provider})`, finalServiceProvider)
            : sql`1=1`,
        ),
      )
      .limit(1)

    if (existing.length) {
      console.log(
        `[upsertShippingRate] Updating existing rate ${existing[0].id} with service_provider: ${finalServiceProvider}`,
      )
      // Build update object - only include service_provider if we have a value
      const updateData: any = {
        rate: fallbackRate.toString(),
        cod_charges: input.cod_charges?.toString() ?? null,
        cod_percent: input.cod_percent?.toString() ?? null,
        min_weight: toWeight(fallbackMinWeight),
        mode: normalizedMode,
        other_charges: input.other_charges?.toString() ?? null,
        last_updated: new Date(),
      }
      // Only update service_provider if we found a value
      if (finalServiceProvider) {
        updateData.service_provider = finalServiceProvider
      }
      await db.update(shippingRates).set(updateData).where(eq(shippingRates.id, existing[0].id))
      if (input.business_type === 'b2c') {
        await replaceShippingRateSlabs(existing[0].id, explicitSlabs)
        if (shouldReplaceCodSlabs) {
          await replaceShippingRateCodSlabs(existing[0].id, explicitCodSlabs)
        }
      }
    } else {
      console.log(
        `[upsertShippingRate] Inserting new rate with service_provider: ${finalServiceProvider}`,
      )
      const insertedRateId = randomUUID()
      await db.insert(shippingRates).values({
        id: insertedRateId,
        courier_id: input.courier_id,
        mode: normalizedMode,
        courier_name: input.courier_name,
        plan_id: input.plan_id,
        min_weight: toWeight(fallbackMinWeight),
        business_type: input.business_type,
        zone_id: r.zone_id,
        type: r.type,
        rate: fallbackRate.toString(),
        cod_charges: input.cod_charges?.toString() ?? null,
        cod_percent: input.cod_percent?.toString() ?? null,
        other_charges: input.other_charges?.toString() ?? null,
        service_provider: finalServiceProvider || null,
        created_at: new Date(),
        last_updated: new Date(),
      } as any)
      if (input.business_type === 'b2c') {
        await replaceShippingRateSlabs(insertedRateId, explicitSlabs)
        if (shouldReplaceCodSlabs) {
          await replaceShippingRateCodSlabs(insertedRateId, explicitCodSlabs)
        }
      }
    }
  }
}

export const createCourier = async (data: {
  courierName: string
  courierId: string
  serviceProvider?: string
  businessType?: ('b2c' | 'b2b')[] // Optional: defaults to ['b2c', 'b2b']
}) => {
  if (!data?.courierName || !data?.courierName?.trim()) throw new Error('Courier name is required')
  if (!data?.serviceProvider) throw new Error('Service provider is required')
  
  const normalizedProvider = normalizeServiceProviderKey(data.serviceProvider)
  const courierId = Number(data?.courierId)
  if (!Number.isFinite(courierId)) {
    throw new Error('Courier ID must be a valid number')
  }
  if (!isVisibleServiceProvider(normalizedProvider)) {
    throw new Error(`Only these service providers can be used: ${visibleServiceProviderList()}`)
  }
  if (normalizedProvider === 'deliveryone' && !DELIVERY_ONE_ALLOWED_COURIER_IDS.includes(courierId)) {
    throw new Error('Only Delhivery Surface and Delhivery Express can be used for DeliveryOne')
  }
  if (normalizedProvider === 'shadowfax' && (courierId !== SHADOWFAX_COURIER_ID || data.businessType?.includes('b2b'))) {
    throw new Error('Shadowfax uses internal courier ID 101 and supports B2C only.')
  }
  if (normalizedProvider === 'shiprocket' && data.businessType?.includes('b2b')) throw new Error('Shiprocket catalog supports B2C only.')
  console.log('data', data)
  // Check if courier already exists for this service provider
  // Same courier ID can exist for different service providers
  const existing = await db
    .select()
    .from(couriers)
    .where(
      and(
        eq(couriers.id, courierId),
        eq(couriers.serviceProvider, normalizedProvider),
      ),
    )
  if (existing.length > 0) throw new Error('Courier already exists for this service provider')

  // Validate and set businessType (default to both if not provided)
  const businessType =
    ['shadowfax','shiprocket'].includes(normalizedProvider) ? ['b2c'] : data?.businessType && data.businessType.length > 0 ? data.businessType : ['b2c', 'b2b']

  // Insert new courier
  const [newCourier] = await db
    .insert(couriers)
    .values({
      name: data?.courierName?.trim(),
      id: courierId,
      serviceProvider: normalizedProvider,
      businessType: businessType,
      ...(['shadowfax','shiprocket'].includes(normalizedProvider) ? { isEnabled: false } : {}),
    } as any)
    .returning()

  return newCourier
}

export const deleteShippingRate = async (
  courierId: number,
  planId: string,
  businessType: 'b2b' | 'b2c',
  zoneId?: string,
  serviceProvider?: string,
  mode?: string,
) => {
  console.log('zone id', zoneId)
  const normalizedMode = normalizeB2CShippingMode(mode)
  const normalizedServiceProvider = normalizeB2CServiceProvider(serviceProvider)
  if (businessType === 'b2c') {
    const deleted = await db
      .delete(shippingRates)
      .where(
        and(
          eq(shippingRates.courier_id, courierId),
          eq(shippingRates.plan_id, planId),
          eq(shippingRates.business_type, 'b2c'),
          normalizedMode ? eq(sql`LOWER(${shippingRates.mode})`, normalizedMode) : sql`1=1`,
          normalizedServiceProvider
            ? eq(sql`LOWER(${shippingRates.service_provider})`, normalizedServiceProvider)
            : sql`1=1`,
          zoneId ? eq(shippingRates.zone_id, zoneId) : sql`1=1`,
        ),
      )
      .returning()

    return deleted.length > 0 ? deleted : null
  }

  if (businessType === 'b2b') {
    if (zoneId) {
      // ✅ B2B Zone-level delete
      const deleted = await db
        .delete(shippingRates)
        .where(
          and(
            eq(shippingRates.courier_id, courierId),
            eq(shippingRates.plan_id, planId),
            eq(shippingRates.business_type, 'b2b'),
            normalizedMode ? eq(sql`LOWER(${shippingRates.mode})`, normalizedMode) : sql`1=1`,
            normalizedServiceProvider
              ? eq(sql`LOWER(${shippingRates.service_provider})`, normalizedServiceProvider)
              : sql`1=1`,
            eq(shippingRates.zone_id, zoneId),
          ),
        )
        .returning()

      return deleted.length > 0 ? deleted : null
    } else {
      // ✅ B2B Courier-level delete (all zones for that courier+plan)
      const deleted = await db
        .delete(shippingRates)
        .where(
          and(
            eq(shippingRates.courier_id, courierId),
            eq(shippingRates.plan_id, planId),
            eq(shippingRates.business_type, 'b2b'),
            normalizedMode ? eq(sql`LOWER(${shippingRates.mode})`, normalizedMode) : sql`1=1`,
            normalizedServiceProvider
              ? eq(sql`LOWER(${shippingRates.service_provider})`, normalizedServiceProvider)
              : sql`1=1`,
          ),
        )
        .returning()

      return deleted.length > 0 ? deleted : null
    }
  }

  return null
}

export const deleteCourierService = async (id: string, serviceProvider: string) => {
  const normalizedProvider = normalizeServiceProviderKey(serviceProvider)
  const exists = await db
    .select()
    .from(couriers)
    .where(and(eq(couriers.id, Number(id)), eq(couriers.serviceProvider, normalizedProvider)))
  if (exists.length === 0) throw new Error('Courier not found')

  await db
    .delete(couriers)
    .where(and(eq(couriers.id, Number(id)), eq(couriers.serviceProvider, normalizedProvider)))
}
