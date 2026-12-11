import { createHash } from 'crypto'
import { Pool } from 'pg'
import { pool } from '../client'
import { ShiprocketApiService, ShiprocketError, shiprocketAccountKey } from './couriers/shiprocketApi.service'
import { buildShiprocketWarehousePayload, confirmedShiprocketPickup, matchShiprocketPickup, shiprocketPickupRows, shiprocketWarehouseReference, ShiprocketPickupPayload } from './couriers/shiprocketWarehousePayload'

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

async function assertPickupNameOwnership(storage: any, account: string, seller: string, warehouse: string | null,
  payload: ShiprocketPickupPayload, existing?: any) {
  const { rows: collisions } = await storage.query(`SELECT p.id FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId"
    WHERE lower(regexp_replace(trim(a."addressNickname"),'\\s+',' ','g'))=lower($1) AND p.id::text<>$2 LIMIT 1`, [payload.pickup_location, warehouse || ''])
  if (collisions.length) throw new ShiprocketError('Another saved warehouse has the same real name. Choose distinct real warehouse names; generated suffixes are disabled.', 409)
  if (existing) {
    const { rows: owners } = await storage.query(`SELECT warehouse_id FROM choicemee_shiprocket_warehouses
      WHERE account_key=$1 AND remote_id=$2 AND (user_id<>$3 OR (warehouse_id IS NOT NULL AND warehouse_id::text<>$4)) LIMIT 1`,
      [account, String(existing.id), seller, warehouse || ''])
    if (owners.length) throw new ShiprocketError('This carrier pickup is mapped to a different warehouse. Administrator reconciliation is required.', 409)
  }
}

/** Caller holds the account-wide lock; successful remote creations are added to this batch's snapshot. */
export async function ensureShiprocketWarehouseRegistration(service: ShiprocketApiService, storage: any, account: string,
  seller: string, key: string, warehouse: string | null, payload: ShiprocketPickupPayload, remote: any[]) {
  const hash = payloadHash(payload)
  const reference = shiprocketWarehouseReference(seller, key, payload)
  try {
    // Names are account-wide. Never mix two sellers/warehouses just because their real names match.
    const existing = remote.find(row => String(row.pickup_location).toLowerCase() === payload.pickup_location.toLowerCase())
    await assertPickupNameOwnership(storage, account, seller, warehouse, payload, existing)
    let result: { remote_id: string; pickup_location: string }, created = false
    if (existing) {
      if (!matchShiprocketPickup(payload, existing)) throw new ShiprocketError('Saved carrier pickup details do not match this warehouse. Administrator reconciliation is required.', 409)
      result = { remote_id: String(existing.id), pickup_location: payload.pickup_location }
      // An earlier response may have been lost. A matching carrier read safely reconciles it.
      await storage.query(`UPDATE choicemee_shiprocket_operations SET state='confirmed',result=$4,updated_at=now()
        WHERE account_key=$1 AND reference=$2 AND step='pickup-address-real-name-v1' AND payload_hash=$3`, [account, reference, hash, result])
    } else {
      const { shiprocketStep } = await import('./shiprocketIntegration.service')
      result = await shiprocketStep(service, reference, 'pickup-address-real-name-v1', payload,
        () => service.invoke('pickup-addresses-add-a-new-pickup-location', { body: payload }),
        response => confirmedShiprocketPickup(payload, response), storage)
      // A confirmed journal alone is insufficient if someone removed/renamed the carrier location.
      // The journal blocks accidental replay; require reconciliation rather than booking a missing name.
      const fresh = shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
      const verified = fresh.find(row => row.pickup_location === payload.pickup_location)
      if (!verified || !matchShiprocketPickup(payload, verified) || String(verified.id) !== result.remote_id) {
        throw new ShiprocketError('Registered pickup is not yet verified in Shiprocket. Reconciliation is required.', 502, true)
      }
      remote.splice(0, remote.length, ...fresh)
      created = true
    }
    await saveState(storage, account, seller, key, warehouse, hash, payload.pickup_location, 'confirmed', result.remote_id, null)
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
    const existing = remote.find(location => location.pickup_location === payload.pickup_location)
    // Already-registered booking reads must not queue behind an account-wide backfill.
    try {
      if (existing) {
        if (!matchShiprocketPickup(payload, existing)) throw new ShiprocketError('Saved carrier pickup details do not match this warehouse. Administrator reconciliation is required.', 409)
        await assertPickupNameOwnership(pool, shiprocketAccountKey(service.config), seller, row.warehouse_id, payload, existing)
        return payload.pickup_location
      }
      return (await syncShiprocketWarehouse(row.warehouse_id, seller, shiprocketAccountKey(service.config))).pickup_location
    }
    catch (error) {
      // A name-only migration must not break an already working address. Never use an
      // old location after an address/contact edit: every saved physical field must still match.
      const legacy = buildShiprocketWarehousePayload(seller, row.warehouse_id, row, row.owner_email, true)
      const old = remote.find(location => location.pickup_location === legacy.pickup_location)
      if (old && matchShiprocketPickup({ ...legacy, ...(payload.lat == null ? {} : { lat: payload.lat, long: payload.long }) }, old)) {
        console.warn('[Shiprocket] Real-name registration needs review; retaining verified legacy pickup for this booking.', { warehouseId: row.warehouse_id })
        return legacy.pickup_location
      }
      throw error
    }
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
export async function syncAllShiprocketWarehouses(limit = 20) {
  if (batchRunning) return { busy: true, processed: 0 }
  batchRunning = true
  try {
    return await withWarehouseAccount(async (service, storage, account) => {
      const { rows } = await storage.query(`${warehouseSelect} ORDER BY p.id`)
      const { rows: states } = await storage.query('SELECT * FROM choicemee_shiprocket_warehouses WHERE account_key=$1', [account])
      const stateMap = new Map(states.map((row: any) => [row.warehouse_key, row]))
      const nameCounts = new Map<string, number>()
      for (const row of rows) { const name = String(row.addressNickname || '').replace(/\s+/g, ' ').trim().toLowerCase(); nameCounts.set(name, (nameCounts.get(name) || 0) + 1) }
      const report = { total: rows.length, processed: 0, created: 0, existing: 0, confirmed: 0, failed: 0, invalid: 0, deferred: 0 }
      // One snapshot per batch, refreshed after each successful write. Never retry a timed-out POST.
      const remote = shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
      for (const row of rows) {
        const previous: any = stateMap.get(row.warehouse_id)
        let hash = '', payload: ShiprocketPickupPayload | undefined
        try { payload = buildShiprocketWarehousePayload(row.seller_id, row.warehouse_id, row, row.owner_email); hash = payloadHash(payload) }
        catch { hash = payloadHash(row) }
        if (previous?.payload_hash === hash && previous.state === 'confirmed' && (nameCounts.get(payload?.pickup_location.toLowerCase() || '') || 0) < 2 &&
          payload && remote.some(r => String(r.id) === previous.remote_id && matchShiprocketPickup(payload!, r))) { report.confirmed++; continue }
        if (previous?.payload_hash === hash && (previous.state === 'invalid' || new Date(previous.next_attempt_at).getTime() > Date.now())) { report.deferred++; continue }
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

export async function shiprocketWarehouseStatus() {
  const { getShiprocketConfig } = await import('./shiprocketIntegration.service')
  const account = shiprocketAccountKey(await getShiprocketConfig())
  const { rows } = await pool.query(`SELECT p.id AS warehouse_id,p."userId" AS seller_id,a.*,u.email AS owner_email,
    COALESCE(w.state,'pending') AS sync_state,w.pickup_location,w.remote_id,w.last_error,w.updated_at AS synced_at,w.payload_hash
    FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId" AND a."userId"=p."userId" JOIN users u ON u.id=p."userId"
    LEFT JOIN choicemee_shiprocket_warehouses w ON w.warehouse_id=p.id AND w.account_key=$1 ORDER BY p.id`, [account])
  const warehouses = rows.map(row => {
    let state = row.sync_state
    if (state === 'confirmed') try {
      if (payloadHash(buildShiprocketWarehousePayload(row.seller_id, row.warehouse_id, row, row.owner_email)) !== row.payload_hash) state = 'pending'
    } catch { state = 'invalid' }
    return { warehouse_id: row.warehouse_id, seller_id: row.seller_id, state, pickup_location: row.pickup_location,
      remote_id: row.remote_id, last_error: typeof row.last_error === 'string' ? row.last_error.replace(/\bShiprocket\b/gi, 'Carrier') : row.last_error, updated_at: row.synced_at }
  })
  return { total: warehouses.length, counts: warehouses.reduce((counts: any, row: any) => ({ ...counts, [row.state]: (counts[row.state] || 0) + 1 }), {}), warehouses }
}
