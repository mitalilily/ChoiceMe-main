import assert from 'node:assert/strict'
import { buildShiprocketWarehousePayload, confirmedShiprocketPickup, isolatedShiprocketPickup, matchedShiprocketPickupVersion, matchShiprocketPickup, postalShiprocketPickup, shiprocketPickupRows, shiprocketWarehouseReference } from '../models/services/couriers/shiprocketWarehousePayload'
import { ShiprocketApiService, ShiprocketError, shiprocketAccountKey } from '../models/services/couriers/shiprocketApi.service'
import { ensureShiprocketWarehouseRegistration } from '../models/services/shiprocketWarehouse.service'
import { pool } from '../models/client'
import { shiprocketBookingLockPool } from '../models/services/shiprocketIntegration.service'

let checks = 0
const check = async (name: string, run: () => any) => { await run(); console.log(`PASS ${name}`); checks++ }
const seller = '11111111-1111-4111-8111-111111111111', warehouse = '22222222-2222-4222-8222-222222222222'
const source = { addressNickname: 'Real Warehouse', contactName: 'Real Contact', contactPhone: '+91 98765 43210', addressLine1: 'Shop 1', addressLine2: 'Real Street', landmark: 'Near Park', city: 'Delhi', state: 'Delhi', pincode: '110004', country: 'India' }
const payload = buildShiprocketWarehousePayload(seller, warehouse, source, 'seller@example.test')
const remoteRow = (id = '123') => ({ ...payload, id })
const journal = new Map<string, any>()
const mappings = new Map<string, any>()
const sqlCalls: any[] = []
const storage: any = { query: async (sql: string, args: any[]) => {
  sqlCalls.push([sql, args])
  const key = `${args[0]}:${args[1]}:${args[2]}`
  if (sql.startsWith('SELECT pickup_location,remote_id')) return { rows: mappings.has(`${args[0]}:${args[1]}`) ? [mappings.get(`${args[0]}:${args[1]}`)] : [] }
  if (sql.startsWith('INSERT INTO choicemee_shiprocket_warehouses')) mappings.set(`${args[0]}:${args[1]}`, { pickup_location: args[5], remote_id: args[7] })
  if (sql.startsWith('SELECT state FROM choicemee_shiprocket_operations')) return { rows: [...journal.entries()].filter(([key, value]) => [args[1], args[2]].some(ref => key.startsWith(`${args[0]}:${ref}:`)) && ['pending','uncertain'].includes(value.state)).map(([, value]) => value) }
  if (sql.startsWith('INSERT INTO choicemee_shiprocket_operations')) {
    if (journal.has(key)) return { rowCount: 0 }
    journal.set(key, { payload_hash: args[3], state: 'pending' }); return { rowCount: 1 }
  }
  if (sql.startsWith('SELECT payload_hash')) return { rows: [journal.get(key)] }
  if (sql.startsWith('UPDATE choicemee_shiprocket_operations SET state=')) {
    // Existing shiprocketStep update and GET reconciliation have different parameter layouts.
    const entry = sql.includes('payload_hash=$3') ? [...journal.entries()].find(([key]) => key.startsWith(`${args[0]}:${args[1]}:`))?.[1] : journal.get(key)
    if (entry) { entry.state = sql.includes("state='confirmed'") ? 'confirmed' : 'uncertain'; entry.result = args[3] }
  }
  if (sql.startsWith('DELETE FROM choicemee_shiprocket_operations')) journal.delete(key)
  return { rows: [], rowCount: 1 }
} }

async function main() {
  await check('uses real combined street, normalized mobile and owner email fallback', () => {
    assert.equal(payload.address, 'Shop 1, Real Street, Near Park')
    assert.equal(payload.phone, '9876543210'); assert.equal(payload.email, 'seller@example.test')
    assert.equal(payload.pickup_location, 'Real Warehouse')
  })
  await check('warehouse-specific contact/email wins over account details', () => {
    const p = buildShiprocketWarehousePayload(seller, warehouse, { ...source, contactEmail: 'warehouse@example.test' }, 'owner@example.test')
    assert.equal(p.email, 'warehouse@example.test'); assert.equal(p.name, source.contactName)
  })
  await check('numeric contact-name placeholders fall back only to the real saved warehouse name', () => {
    const p = buildShiprocketWarehousePayload(seller, warehouse, { ...source, contactName: '9876543210' }, 'seller@example.test')
    assert.equal(p.name, 'Real Warehouse')
    assert.equal(buildShiprocketWarehousePayload(seller, warehouse, { ...source, contactName: '9876543210' }, 'seller@example.test', true).name, '9876543210')
  })
  await check('same address stable across timestamps, flags, scheduling and harmless whitespace', () => {
    const other = buildShiprocketWarehousePayload(seller, warehouse, { ...source, contactPhone: '9876543210', updatedAt: new Date(), isPrimary: false, pickup_date: '2030-01-01', city: '  Delhi ' }, ' SELLER@EXAMPLE.TEST ')
    assert.deepEqual(other, payload)
  })
  await check('real name stays unchanged; private version keys isolate edits, sellers and warehouses', () => {
    const edited = buildShiprocketWarehousePayload(seller, warehouse, { ...source, contactPhone: '9123456789' }, 'seller@example.test')
    assert.equal(edited.pickup_location, payload.pickup_location)
    assert.notEqual(shiprocketWarehouseReference(seller, warehouse, edited), shiprocketWarehouseReference(seller, warehouse, payload))
    assert.notEqual(shiprocketWarehouseReference('other-seller', warehouse, payload), shiprocketWarehouseReference(seller, warehouse, payload))
    assert.notEqual(shiprocketWarehouseReference(seller, 'other-warehouse', payload), shiprocketWarehouseReference(seller, warehouse, payload))
    assert.match(buildShiprocketWarehousePayload(seller, warehouse, source, 'seller@example.test', true).pickup_location, /^CM[a-f0-9]{30}$/)
  })
  await check('real names stay intact; long names use a bounded private carrier reference', () => {
    assert.equal(buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressNickname: "Falak's Closet" }, 'seller@example.test').pickup_location, "Falak's Closet")
    assert.match(buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressNickname: 'X'.repeat(37) }, 'seller@example.test').pickup_location, /^CM-[a-f0-9]{32}$/)
  })
  await check('explicit real premise at end of a long street moves to first line; phone numbers never become premise numbers', () => {
    const street = `${'Real Street '.repeat(8)}House No 42`
    const p = buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressLine1: street, addressLine2: '', landmark: '' }, 'seller@example.test')
    assert.ok(p.address.startsWith('House No 42, ')); assert.ok(p.address_2)
    const historic = buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressLine1: street, addressLine2: '', landmark: '' }, 'seller@example.test', true)
    assert.equal(historic.address + historic.address_2, street)
    const phoneStreet = `${'Real Street '.repeat(8)}Road 9876543210`
    const phone = buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressLine1: phoneStreet, addressLine2: '', landmark: '' }, 'seller@example.test')
    assert.equal(phone.address + phone.address_2, phoneStreet)
  })
  await check('isolated identity is deterministic and separates sellers, warehouses and edited versions', () => {
    const p = isolatedShiprocketPickup(seller, warehouse, payload)
    assert.deepEqual(p, isolatedShiprocketPickup(seller, warehouse, payload))
    for (const variant of [isolatedShiprocketPickup('other', warehouse, payload), isolatedShiprocketPickup(seller, 'other', payload), isolatedShiprocketPickup(seller, warehouse, {...payload,phone:'9123456789'})]) assert.notEqual(variant.pickup_location,p.pickup_location)
    assert.equal(p.address,payload.address);assert.equal(p.name,payload.name)
  })
  await check('unnumbered locality uses only complete saved postal fields, keeping its real PIN in the first line', () => {
    const p=buildShiprocketWarehousePayload(seller,warehouse,{...source,addressLine1:'Lalbazar',addressLine2:'',landmark:''},'seller@example.test')
    const postal=postalShiprocketPickup(p)
    assert.equal(postal.address,'Lalbazar, Delhi, Delhi, 110004');assert.equal(postal.address_2,'')
    assert.equal(p.address,'Lalbazar');assert.equal(postal.pin_code,p.pin_code)
    const long=postalShiprocketPickup({...p,address:'Genuine locality '.repeat(5),address_2:'Near the saved market'})
    assert.ok(Array.from(long.address).length<=80);assert.ok(long.address.endsWith(', 110004'))
    assert.ok(Array.from(long.address_2.trim()).length>=10)
    assert.ok((long.address+long.address_2).includes('Near the saved market'))
    assert.ok(matchedShiprocketPickupVersion(p,{...postal,id:123}))
    assert.equal(matchedShiprocketPickupVersion(p,{...postal,id:123,pin_code:'110011'}),undefined)
    assert.equal(matchedShiprocketPickupVersion(p,{...postal,id:123,city:'Another city'}),undefined)
  })
  await check('boundary-length addresses never create a one-to-nine-character secondary line or pad fake text', () => {
    for(let size=81;size<90;size++){
      const street=`House 42 ${'X'.repeat(size-9)}`
      const p=buildShiprocketWarehousePayload(seller,warehouse,{...source,addressLine1:street,addressLine2:'',landmark:''},'seller@example.test')
      assert.equal(p.address+p.address_2,street);assert.ok(Array.from(p.address).length<=80);assert.ok(p.address_2.trim().length>=10)
    }
    const p={...payload,address:'Genuine locality '.repeat(3),address_2:'',city:'Srinagar',state:'Jammu and Kashmir',pin_code:'190001'}
    const postal=postalShiprocketPickup(p)
    assert.ok(postal.address.length<=80);assert.ok(!postal.address_2||postal.address_2.trim().length>=10)
    const previous=postalShiprocketPickup(p,true)
    assert.ok(matchedShiprocketPickupVersion(p,{...previous,id:123}),'previous accepted postal splits remain readable')
  })
  await check('only genuine supplied coordinate pairs are sent and verified', () => {
    const geo = buildShiprocketWarehousePayload(seller, warehouse, { ...source, latitude: '28.6', longitude: '77.2' }, 'seller@example.test')
    assert.equal(geo.lat, 28.6); assert.equal(geo.long, 77.2)
    assert.equal(matchShiprocketPickup(geo, { ...geo, id: 123 }), true)
    assert.equal(matchShiprocketPickup(geo, { ...geo, id: 123, lat: 0 }), false)
    assert.equal('lat' in buildShiprocketWarehousePayload(seller, warehouse, { ...source, latitude: '0', longitude: '0' }, 'seller@example.test'), false)
  })
  await check('Unicode street is split at 80 characters without truncation or broken surrogate pairs', () => {
    const street = '🏠'.repeat(90)
    const p = buildShiprocketWarehousePayload(seller, warehouse, { ...source, addressLine1: street, addressLine2: '', landmark: '' }, 'seller@example.test')
    assert.ok(Array.from(p.address).length <= 80); assert.equal(p.address + p.address_2, street)
    assert.ok(Array.from(p.address_2).length >= 10)
  })
  await check('invalid details rejected before transport without fabricating data', () => {
    for (const delta of [{ contactPhone: '123' }, { pincode: '000000' }, { contactName: '', addressNickname: '' }, { city: '' }, { country: 'USA' }, { addressLine1: 'A', addressLine2: '', landmark: '' }]) {
      assert.throws(() => buildShiprocketWarehousePayload(seller, warehouse, { ...source, ...delta }, 'seller@example.test'), (e: any) => e.statusCode === 422)
    }
    assert.throws(() => buildShiprocketWarehousePayload(seller, warehouse, source, ''), (e: any) => e.statusCode === 422)
  })
  await check('carrier snapshot and write confirmation require identifiers and matching content', () => {
    assert.equal(matchShiprocketPickup(payload, remoteRow()), true)
    assert.equal(matchShiprocketPickup(payload, { ...remoteRow(), phone: '9123456789' }), false)
    assert.equal(matchShiprocketPickup(payload, { ...remoteRow(), id: undefined }), false)
    assert.throws(() => shiprocketPickupRows({ success: true }))
    for (const result of [{ success: true }, { success: false }, { success: true, pickup_id: 123, address: { pickup_code: 'wrong' } }]) {
      assert.throws(() => confirmedShiprocketPickup(payload, result), (e: any) => e.ambiguous)
    }
  })
  let posts = 0, remote: any[] = [], failure = false
  const service: any = { config: { token: 'mock-only' }, invoke: async (operation: string, input: any) => {
    if (operation === 'pickup-addresses-get-all-pickup-locations') return { data: { shipping_address: [...remote] } }
    assert.equal(operation, 'pickup-addresses-add-a-new-pickup-location')
    posts++
    if (failure) throw new ShiprocketError('Connection timed out.', 502, true)
    const id = String(122 + posts)
    remote.push({ ...input.body, id })
    return { success: true, pickup_id: Number(id), address: { pickup_code: input.body.pickup_location, id } }
  } }
  const account = shiprocketAccountKey(service.config)
  const ensure = (snapshot = remote) => ensureShiprocketWarehouseRegistration(service, storage, account, seller, warehouse, warehouse, payload, snapshot)
  await check('successful create is read-back verified, journaled and reused without another POST', async () => {
    assert.equal((await ensure()).remote_id, '123'); assert.equal(posts, 1)
    assert.equal((await ensure()).created, false); assert.equal(posts, 1)
  })
  await check('same-name wrong address creates an isolated origin, never overwrites or books the old address', async () => {
    remote = [{ ...remoteRow(), address: 'Different address' }]
    const result = await ensure()
    assert.equal(result.pickup_location, isolatedShiprocketPickup(seller,warehouse,payload).pickup_location)
    assert.equal(posts,2); assert.equal(remote[0].address,'Different address')
    assert.equal((await ensure()).created,false);assert.equal(posts,2)
  })
  await check('duplicate real names and another warehouse ownership use isolated origins', async () => {
    for (const fragment of ['SELECT p.id FROM pickup_addresses', 'SELECT warehouse_id FROM choicemee_shiprocket_warehouses']) {
      journal.clear();mappings.clear();remote=[remoteRow()]
      const colliding = { query: async (sql: string, args: any[]) => sql.includes(fragment) ? { rows: [{ warehouse_id: 'other' }] } : storage.query(sql, args) }
      const result = await ensureShiprocketWarehouseRegistration(service, colliding, account, seller, warehouse, warehouse, payload, remote)
      assert.equal(result.pickup_location,isolatedShiprocketPickup(seller,warehouse,payload).pickup_location)
    }
    assert.equal(posts,4)
  })
  await check('edited contact creates a new verified version; prior pickup remains untouched', async () => {
    journal.clear();mappings.clear();remote=[remoteRow()]
    const edited={...payload,phone:'9123456789'}
    const result=await ensureShiprocketWarehouseRegistration(service,storage,account,seller,warehouse,warehouse,edited,remote)
    assert.equal(result.pickup_location,isolatedShiprocketPickup(seller,warehouse,edited).pickup_location)
    assert.equal(remote[0].phone,payload.phone)
    const before=posts
    assert.equal((await ensureShiprocketWarehouseRegistration(service,storage,account,seller,warehouse,warehouse,edited,remote)).created,false)
    assert.equal(posts,before)
  })
  await check('timeout is never automatically retried; GET reconciliation recovers lost response', async () => {
    journal.clear(); mappings.clear(); remote = []; failure = true
    await assert.rejects(ensure(), (e: any) => e.ambiguous)
    await assert.rejects(ensure(), (e: any) => e.statusCode === 409)
    assert.equal(posts, 6)
    remote = [remoteRow()]; failure = false
    assert.equal((await ensure()).remote_id, '123'); assert.equal(posts, 6)
    assert.equal([...journal.values()][0].state, 'confirmed')
  })
  await check('validation errors expose allowed field names only, never upstream values/secrets', async () => {
    const http: any = { request: async () => { throw { response: { status: 422, data: { errors: { phone: ['private-value'], 'SECRET-TOKEN': ['hidden'] }, message: 'secret' } } } } }
    await assert.rejects(new ShiprocketApiService({ token: 'mock-only' }, http).invoke('pickup-addresses-add-a-new-pickup-location'), (e: any) => e.message.includes('phone') && !JSON.stringify(e).includes('SECRET') && !e.message.includes('private-value') && !e.message.includes('secret'))
  })
  await check('nested carrier premise-number validation is actionable without exposing raw error values', async () => {
    const http: any = { request: async () => { throw { response: { status: 422, data: { message: JSON.stringify({ address: ['Address line 1 should have House no / Flat no / Road no. private-data'] }) } } } } }
    await assert.rejects(new ShiprocketApiService({ token: 'mock-only' }, http).invoke('pickup-addresses-add-a-new-pickup-location'), (e: any) => e.message.includes('real house/flat/road number') && !e.message.includes('private-data'))
  })
  console.log(`${checks} warehouse contract groups passed; no live writes or shipments.`)
}
main().then(() => { void pool.end(); void shiprocketBookingLockPool.end() }).catch(error => { console.error(error); process.exitCode = 1; void pool.end(); void shiprocketBookingLockPool.end() })
