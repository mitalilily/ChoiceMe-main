import { createHash } from 'crypto'
import { Pool } from 'pg'
import { pool } from '../client'
import { ShiprocketApiService, ShiprocketError, shiprocketAccountKey } from './couriers/shiprocketApi.service'
import { buildShiprocketWarehousePayload, confirmedShiprocketPickup, isolatedShiprocketPickup, matchedShiprocketPickupVersion, matchShiprocketPickup, postalShiprocketPickup, shiprocketPickupRows, shiprocketWarehouseReference, ShiprocketPickupPayload } from './couriers/shiprocketWarehousePayload'

const warehouseSelect = `SELECT p.id AS warehouse_id,p."userId" AS seller_id,a.*,u.email AS owner_email
 FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId" AND a."userId"=p."userId"
 JOIN users u ON u.id=p."userId"`
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const payloadHash = (payload: any) => createHash('sha256').update(JSON.stringify(payload)).digest('hex')
// Never borrow the order-lock pool here: two concurrent bookings could occupy both
// of its connections and deadlock while each waits for a warehouse-sync connection.
export const shiprocketWarehousePool = new Pool({ ...pool.options, max: 1, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000, allowExitOnIdle: true })
shiprocketWarehousePool.on('error', () => console.warn('[Shiprocket] Warehouse connection interrupted.'))

// Separate bounded connection, not a transaction/connection from a warehouse save or booking.
// Runtime import avoids a configuration/booking module initialization cycle.
async function withWarehouseAccount<T>(run: (service: ShiprocketApiService, storage: any, account: string) => Promise<T>): Promise<T> {
  const { getShiprocketService } = await import('./shiprocketIntegration.service')
  const service = await getShiprocketService(true), account = shiprocketAccountKey(service.config)
  const storage = await shiprocketWarehousePool.connect()
  const lock = `shiprocket-warehouses:${account}`
  let acquired = false, releaseError: Error | undefined
  try {
    acquired = (await storage.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [lock])).rows[0].locked
    if (!acquired) throw new ShiprocketError('Warehouse sync is running. Please retry shortly.', 503)
    return await run(service, storage, account)
  } finally {
    if (acquired) try { await storage.query('SELECT pg_advisory_unlock(hashtext($1))', [lock]) } catch { releaseError = new Error('Warehouse lock connection interrupted') }
    storage.release(releaseError)
  }
}

async function saveState(storage: any, account: string, seller: string, key: string, warehouse: string | null,
  hash: string, name: string, state: string, remoteId: string | null, error: string | null) {
  await storage.query(`INSERT INTO choicemee_shiprocket_warehouses
    (account_key,warehouse_key,user_id,warehouse_id,payload_hash,pickup_location,state,remote_id,last_error,next_attempt_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '15 minutes')
    ON CONFLICT(account_key,warehouse_key) DO UPDATE SET user_id=excluded.user_id,warehouse_id=excluded.warehouse_id,
    payload_hash=excluded.payload_hash,pickup_location=excluded.pickup_location,state=excluded.state,
    remote_id=excluded.remote_id,last_error=excluded.last_error,next_attempt_at=excluded.next_attempt_at,updated_at=now()`,
    [account, key, seller, warehouse, hash, name, state, remoteId, error])
}

async function pickupOwnedElsewhere(storage: any, account: string, seller: string, warehouse: string | null, existing: any) {
  const { rows: owners } = await storage.query(`SELECT warehouse_id FROM choicemee_shiprocket_warehouses
      WHERE account_key=$1 AND remote_id=$2 AND (user_id<>$3 OR (warehouse_id IS NOT NULL AND warehouse_id::text<>$4)) LIMIT 1`,
    [account, String(existing.id), seller, warehouse || ''])
  return owners.length > 0
}

async function pickupNameCollision(storage: any, warehouse: string | null, name: string) {
  const { rows } = await storage.query(`SELECT p.id FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId"
    WHERE lower(regexp_replace(trim(a."addressNickname"),'\\s+',' ','g'))=lower($1) AND p.id::text<>$2 LIMIT 1`, [name, warehouse || ''])
  return rows.length > 0
}

/** Read-only resolution. A mapping is useful only while its full physical/contact version matches. */
export async function verifiedShiprocketWarehousePickup(service: ShiprocketApiService, storage: any, account: string,
  seller: string, key: string, warehouse: string | null, payload: ShiprocketPickupPayload, remote: any[], legacy?: ShiprocketPickupPayload) {
  const { rows: [saved] } = await storage.query(`SELECT pickup_location,remote_id FROM choicemee_shiprocket_warehouses WHERE account_key=$1 AND warehouse_key=$2 AND user_id=$3`, [account, key, seller])
  const isolated = isolatedShiprocketPickup(seller, key, payload)
  const candidates = [
    ...(saved?.remote_id ? remote.filter(r => String(r.id) === saved.remote_id && r.pickup_location === saved.pickup_location) : []),
    ...remote.filter(r => r.pickup_location === isolated.pickup_location),
    ...remote.filter(r => r.pickup_location === payload.pickup_location),
    ...(legacy ? remote.filter(r => r.pickup_location === legacy.pickup_location) : []),
  ]
  for (const row of candidates) {
    const expected = legacy && row.pickup_location === legacy.pickup_location
      ? { ...legacy, ...(payload.lat == null ? {} : { lat: payload.lat, long: payload.long }) }
      : { ...payload, pickup_location: row.pickup_location }
    if (!matchedShiprocketPickupVersion(expected, row) || await pickupOwnedElsewhere(storage, account, seller, warehouse, row)) continue
    const alreadyMapped = saved?.remote_id === String(row.id)
    if (!alreadyMapped && row.pickup_location === payload.pickup_location && await pickupNameCollision(storage, warehouse, payload.pickup_location)) continue
    return { remote_id: String(row.id), pickup_location: String(row.pickup_location) }
  }
  return undefined
}

/** Caller holds the account-wide lock; successful remote creations are added to this batch's snapshot. */
export async function ensureShiprocketWarehouseRegistration(service: ShiprocketApiService, storage: any, account: string,
  seller: string, key: string, warehouse: string | null, payload: ShiprocketPickupPayload, remote: any[]) {
  const hash = payloadHash(payload)
  try {
    const verified = await verifiedShiprocketWarehousePickup(service, storage, account, seller, key, warehouse, payload, remote)
    let result: { remote_id: string; pickup_location: string }, created = false
    // Conflicting names and edits create an isolated version, never overwrite another
    // seller's origin or mutate the pickup used by an already-booked shipment.
    const useIsolated = remote.some(r => String(r.pickup_location).toLowerCase() === payload.pickup_location.toLowerCase()) ||
      await pickupNameCollision(storage, warehouse, payload.pickup_location)
    const carrierPayload = verified
      ? matchedShiprocketPickupVersion(payload, remote.find(r => String(r.id) === verified.remote_id))!
      : { ...postalShiprocketPickup(payload), pickup_location: useIsolated ? isolatedShiprocketPickup(seller, key, payload).pickup_location : payload.pickup_location }
    const reference = shiprocketWarehouseReference(seller, key, carrierPayload)
    const step = carrierPayload.pickup_location === payload.pickup_location ? 'pickup-address-real-name-v1' : 'pickup-address-isolated-v1'
    if (verified) {
      result = verified
      await storage.query(`UPDATE choicemee_shiprocket_operations SET state='confirmed',result=$4,updated_at=now()
        WHERE account_key=$1 AND reference=$2 AND payload_hash=$3`, [account, reference, payloadHash(carrierPayload), result])
    } else {
      // Never step around an ambiguous create merely because a name collision appeared later.
      const originalReference = shiprocketWarehouseReference(seller, key, payload)
      const { rows: pending } = await storage.query(`SELECT state FROM choicemee_shiprocket_operations WHERE account_key=$1 AND reference IN ($2,$3) AND step LIKE 'pickup-address-%' AND state IN ('pending','uncertain') LIMIT 1`, [account, originalReference, reference])
      if (pending.length) throw new ShiprocketError('Carrier pickup registration is pending or uncertain. Reconciliation is required before retrying.', 409)
      const collision = remote.find(r => r.pickup_location === carrierPayload.pickup_location)
      if (collision) throw new ShiprocketError('Isolated carrier pickup has conflicting details. Administrator reconciliation is required.', 409)
      const { shiprocketStep } = await import('./shiprocketIntegration.service')
      result = await shiprocketStep(service, reference, step, carrierPayload,
        () => service.invoke('pickup-addresses-add-a-new-pickup-location', { body: carrierPayload }),
        response => confirmedShiprocketPickup(carrierPayload, response), storage)
      // A confirmed journal alone is insufficient if someone removed/renamed the carrier location.
      // The journal blocks accidental replay; require reconciliation rather than booking a missing name.
      const fresh = shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
      const verified = fresh.find(row => row.pickup_location === carrierPayload.pickup_location)
      if (!verified || !matchShiprocketPickup(carrierPayload, verified) || String(verified.id) !== result.remote_id) {
        throw new ShiprocketError('Registered pickup is not yet verified in Shiprocket. Reconciliation is required.', 502, true)
      }
      remote.splice(0, remote.length, ...fresh)
      created = true
    }
    await saveState(storage, account, seller, key, warehouse, hash, result.pickup_location, 'confirmed', result.remote_id, null)
    return { ...result, created }
  } catch (error) {
    const safe = error instanceof ShiprocketError ? error : new ShiprocketError('Warehouse synchronization interrupted.', 502, true)
    await saveState(storage, account, seller, key, warehouse, hash, payload.pickup_location,
      safe.ambiguous || safe.statusCode === 409 ? 'uncertain' : safe.statusCode === 422 ? 'invalid' : 'failed', null, safe.message).catch(() => {})
    throw safe
  }
}

async function registerSavedWarehouse(service: ShiprocketApiService, storage: any, account: string, row: any, remote: any[]) {
  let payload: ShiprocketPickupPayload
  try { payload = buildShiprocketWarehousePayload(row.seller_id, row.warehouse_id, row, row.owner_email) }
  catch (error) {
    if (error instanceof ShiprocketError) {
      const hash = payloadHash(row)
      await saveState(storage, account, row.seller_id, row.warehouse_id, row.warehouse_id, hash, '', 'invalid', null, error.message)
    }
    throw error
  }
  return ensureShiprocketWarehouseRegistration(service, storage, account, row.seller_id, row.warehouse_id, row.warehouse_id, payload, remote)
}

export async function syncShiprocketWarehouse(warehouseId: string, seller: string, expectedAccount?: string) {
  if (!uuid.test(warehouseId) || !uuid.test(seller)) throw new ShiprocketError('Invalid warehouse identifier.', 400)
  return withWarehouseAccount(async (service, storage, account) => {
    if (expectedAccount && expectedAccount !== account) throw new ShiprocketError('Carrier credentials changed. Please retry.', 409)
    const { rows: [row] } = await storage.query(`${warehouseSelect} WHERE p.id=$1 AND p."userId"=$2`, [warehouseId, seller])
    if (!row) throw new ShiprocketError('Warehouse not found for this seller.', 404)
    return registerSavedWarehouse(service, storage, account, row, shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations')))
  })
}

// Fire only after local COMMIT. A temporary carrier outage must not lose a saved warehouse.
// Periodic reconciliation is the durable safety net if the process exits before this callback runs.
export function scheduleShiprocketWarehouseSync(warehouseId: string, seller: string) {
  setImmediate(() => { syncShiprocketWarehouse(warehouseId, seller).catch(error => {
    console.warn('[Shiprocket] Warehouse saved locally; automatic sync will retry.', {
      warehouseId, status: error instanceof ShiprocketError ? error.statusCode : 503,
    })
  }) })
}

export async function resolveShiprocketBookingPickup(service: ShiprocketApiService, params: any, seller: string, email: string) {
  // The selected local warehouse is authoritative; never use another seller's ID or arbitrary stale order JSON.
  if (params.pickup_location_id) {
    const id = String(params.pickup_location_id)
    if (!uuid.test(id)) throw new ShiprocketError('Select a saved pickup warehouse ID.', 400)
    const { rows: [row] } = await pool.query(`${warehouseSelect} WHERE p."userId"=$1 AND p.id=$2 AND p."isPickupEnabled"=true`, [seller, id])
    if (!row) throw new ShiprocketError('Pickup warehouse not found for this seller.', 404)
    const payload = buildShiprocketWarehousePayload(seller, row.warehouse_id, row, row.owner_email)
    const remote = shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
    const legacy = buildShiprocketWarehousePayload(seller, row.warehouse_id, row, row.owner_email, true)
    const verified = await verifiedShiprocketWarehousePickup(service, pool, shiprocketAccountKey(service.config), seller, row.warehouse_id, row.warehouse_id, payload, remote, legacy)
    // Healthy booking reads never queue behind a bulk sync; selected seller-owned
    // data, not an arbitrary same-name pickup, remains authoritative.
    if (verified) return verified.pickup_location
    return (await syncShiprocketWarehouse(row.warehouse_id, seller, shiprocketAccountKey(service.config))).pickup_location
  }
  // External API callers can supply an address without saving a warehouse first.
  const payload = buildShiprocketWarehousePayload(seller, 'adhoc', params.pickup || {}, email)
  return withWarehouseAccount(async (lockedService, storage, account) => {
    if (shiprocketAccountKey(service.config) !== account) throw new ShiprocketError('Carrier credentials changed. Please retry.', 409)
    const remote = shiprocketPickupRows(await lockedService.invoke('pickup-addresses-get-all-pickup-locations'))
    try {
      return (await ensureShiprocketWarehouseRegistration(lockedService, storage, account, seller, `adhoc:${shiprocketWarehouseReference(seller, 'adhoc', payload)}`, null, payload, remote)).pickup_location
    } catch (error) {
      const legacy = buildShiprocketWarehousePayload(seller, 'adhoc', params.pickup || {}, email, true)
      const old = remote.find(location => location.pickup_location === legacy.pickup_location)
      if (old && matchShiprocketPickup({ ...legacy, ...(payload.lat == null ? {} : { lat: payload.lat, long: payload.long }) }, old)) return legacy.pickup_location
      throw error
    }
  })
}

let batchRunning = false
export async function syncAllShiprocketWarehouses(limit = 20, recheckInvalid = false) {
  if (batchRunning) return { busy: true, processed: 0 }
  batchRunning = true
  try {
    return await withWarehouseAccount(async (service, storage, account) => {
      const { rows } = await storage.query(`${warehouseSelect} ORDER BY p.id`)
      const { rows: states } = await storage.query('SELECT * FROM choicemee_shiprocket_warehouses WHERE account_key=$1', [account])
      const stateMap = new Map(states.map((row: any) => [row.warehouse_key, row]))
      const report = { total: rows.length, processed: 0, created: 0, existing: 0, confirmed: 0, failed: 0, invalid: 0, deferred: 0 }
      // One snapshot per batch, refreshed after each successful write. Never retry a timed-out POST.
      const remote = shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
      for (const row of rows) {
        const previous: any = stateMap.get(row.warehouse_id)
        let hash = '', payload: ShiprocketPickupPayload | undefined
        try { payload = buildShiprocketWarehousePayload(row.seller_id, row.warehouse_id, row, row.owner_email); hash = payloadHash(payload) }
        catch { hash = payloadHash(row) }
        if (previous?.payload_hash === hash && previous.state === 'confirmed' && payload &&
          remote.some(r => String(r.id) === previous.remote_id && r.pickup_location === previous.pickup_location && matchedShiprocketPickupVersion(payload!, r))) { report.confirmed++; continue }
        if (!recheckInvalid && previous?.payload_hash === hash && (previous.state === 'invalid' || new Date(previous.next_attempt_at).getTime() > Date.now())) { report.deferred++; continue }
        if (report.processed >= Math.max(1, Math.min(500, limit))) { report.deferred++; continue }
        report.processed++
        try {
          // Re-read after potentially slow carrier calls: edits during a backfill are not overwritten with an old snapshot.
          const { rows: [current] } = await storage.query(`${warehouseSelect} WHERE p.id=$1 AND p."userId"=$2`, [row.warehouse_id, row.seller_id])
          if (!current) { report.deferred++; continue }
          const result = await registerSavedWarehouse(service, storage, account, current, remote)
          report[result.created ? 'created' : 'existing']++
        } catch (error) {
          if (error instanceof ShiprocketError && error.statusCode === 422) report.invalid++
          else report.failed++
          // Credentials/rate limits affect the whole account: stop instead of hammering every seller.
          if (error instanceof ShiprocketError && [401, 403, 429].includes(error.statusCode)) break
        }
        // Bound API traffic, including the read-after-create verification.
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      return report
    })
  } finally { batchRunning = false }
}

export async function shiprocketWarehouseStatus(seller?: string, ids?: string[]) {
  const { getShiprocketConfig } = await import('./shiprocketIntegration.service')
  const account = shiprocketAccountKey(await getShiprocketConfig())
  const { rows } = await pool.query(`SELECT p.id AS warehouse_id,p."userId" AS seller_id,a.*,u.email AS owner_email,
    COALESCE(w.state,'pending') AS sync_state,w.pickup_location,w.remote_id,w.last_error,w.updated_at AS synced_at,w.payload_hash
    FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId" AND a."userId"=p."userId" JOIN users u ON u.id=p."userId"
    LEFT JOIN choicemee_shiprocket_warehouses w ON w.warehouse_id=p.id AND w.account_key=$1
    WHERE ($2::uuid IS NULL OR p."userId"=$2::uuid) AND ($3::uuid[] IS NULL OR p.id=ANY($3::uuid[])) ORDER BY p.id`, [account, seller || null, ids || null])
  const warehouses = rows.map(row => {
    let state = row.sync_state
    try {
      if (payloadHash(buildShiprocketWarehousePayload(row.seller_id, row.warehouse_id, row, row.owner_email)) !== row.payload_hash) state = 'pending'
    } catch { state = 'invalid' }
    return { warehouse_id: row.warehouse_id, seller_id: row.seller_id, state, pickup_location: row.pickup_location,
      remote_id: row.remote_id, last_error: typeof row.last_error === 'string' ? row.last_error.replace(/\bShiprocket\b/gi, 'Carrier') : row.last_error, updated_at: row.synced_at }
  })
  return { total: warehouses.length, counts: warehouses.reduce((counts: any, row: any) => ({ ...counts, [row.state]: (counts[row.state] || 0) + 1 }), {}), warehouses }
}
