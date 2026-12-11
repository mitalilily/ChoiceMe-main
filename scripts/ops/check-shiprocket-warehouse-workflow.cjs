// Compiled-service integration contracts with fake DB/carriers. No network or live writes.
const assert=require('node:assert/strict'),path=require('node:path')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
process.env.DATABASE_URL='postgresql://test:test@127.0.0.1:1/test'
const load=name=>require(path.join(backend,`dist/${name}`))
const client=load('models/client'),warehouse=load('models/services/shiprocketWarehouse.service'),tables=load('models/schema/pickupAddresses')
const carriers=['delhivery','deliveryone','ekart'].map(name=>load(`models/services/couriers/${name}.service`))
const seller='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222'
const address={id:'33333333-3333-4333-8333-333333333333',userId:seller,type:'pickup',contactName:'Warehouse Contact',contactPhone:'9876543210',contactEmail:null,addressNickname:'Warehouse',addressLine1:'Real Street 12',city:'Delhi',state:'Delhi',country:'India',pincode:'110004'}
const pickup={id,userId:seller,addressId:address.id,rtoAddressId:address.id,isPrimary:true,isPickupEnabled:true}
const original={db:client.db,query:client.pool.query,schedule:warehouse.scheduleShiprocketWarehouseSync}
const events=[],hooks=[],restores=[]
let rollback=false
const chain=rows=>({where(){return this},from(){return this},set(){return this},orderBy(){return this},values(){return this},returning:async()=>rows,limit:async()=>rows,then(resolve,reject){return Promise.resolve(rows).then(resolve,reject)}})
const txn={execute:async()=>{},query:{pickupAddresses:{findFirst:async()=>undefined}},select:selection=>chain(selection?[{count:0}]:[address]),insert:table=>chain([table===tables.addresses?address:pickup]),update:table=>chain([table===tables.addresses?{...address,contactPhone:'9123456789'}:pickup])}
client.db={transaction:async fn=>{events.push('begin');const result=await fn(txn);if(rollback){events.push('rollback');throw new Error('mock rollback')}events.push('commit');return result},update:()=>chain([pickup])}
warehouse.scheduleShiprocketWarehouseSync=(warehouseId,userId)=>{events.push('hook');hooks.push({warehouseId,userId})}
for(const mod of carriers)for(const value of Object.values(mod))if(typeof value==='function'&&value.prototype){
  for(const name of ['createWarehouse','updateWarehouse'])if(value.prototype[name]){
    const previous=value.prototype[name];value.prototype[name]=async()=>({success:true});restores.push(()=>value.prototype[name]=previous)
  }
}
;(async()=>{
  const service=load('models/services/pickupAddresses.service')
  await service.createPickupAddressService({pickup:address},seller)
  assert.deepEqual(events,['begin','commit','hook']);assert.deepEqual(hooks,[{warehouseId:id,userId:seller}])
  events.length=0;hooks.length=0
  await service.updatePickupAddressService(id,seller,{pickup:{contactPhone:'9123456789'}})
  assert.deepEqual(events,['begin','commit','hook']);assert.deepEqual(hooks,[{warehouseId:id,userId:seller}])
  events.length=0;hooks.length=0;rollback=true
  await assert.rejects(service.createPickupAddressService({pickup:address},seller))
  assert.deepEqual(events,['begin','rollback']);assert.equal(hooks.length,0)
  console.log('PASS create/edit hooks run only after commit; rollback never registers a Shiprocket pickup (offline)')
  warehouse.scheduleShiprocketWarehouseSync=original.schedule
  const {buildShiprocketWarehousePayload}=load('models/services/couriers/shiprocketWarehousePayload')
  const payload=buildShiprocketWarehousePayload(seller,id,address,'seller@example.test')
  let carrierReads=0,bookingAddress=address,carrierRows=[{...payload,id:123}]
  const carrier={config:{token:'mock-only'},invoke:async operation=>{
    assert.equal(operation,'pickup-addresses-get-all-pickup-locations');carrierReads++
    return {data:{shipping_address:carrierRows}}
  }}
  client.pool.query=async(sql,args)=>{
    if(sql.startsWith('SELECT pickup_location,remote_id'))return {rows:[]}
    if(sql.startsWith('SELECT p.id FROM pickup_addresses')||sql.startsWith('SELECT warehouse_id FROM choicemee_shiprocket_warehouses'))return {rows:[]}
    assert.ok(sql.includes('p."userId"=$1'),'seller scope is required')
    return {rows:args[0]===seller?[{...bookingAddress,warehouse_id:id,seller_id:seller,owner_email:'seller@example.test'}]:[]}
  }
  assert.equal(await warehouse.resolveShiprocketBookingPickup(carrier,{pickup_location_id:id,pickup:{phone:'000',address:'untrusted stale JSON'}},seller,'different@example.test'),payload.pickup_location)
  await assert.rejects(warehouse.resolveShiprocketBookingPickup(carrier,{pickup_location_id:id},'44444444-4444-4444-8444-444444444444','other@example.test'),error=>error.statusCode===404)
  await assert.rejects(warehouse.resolveShiprocketBookingPickup(carrier,{pickup_location_id:'duplicate nickname'},seller,'seller@example.test'),error=>error.statusCode===400)
  assert.equal(carrierReads,1)
  console.log('PASS booking uses saved warehouse contact, isolates sellers and reuses remote version without blocking on bulk-sync lock (offline)')
  const legacy=buildShiprocketWarehousePayload(seller,id,address,'seller@example.test',true)
  carrierRows=[{...payload,id:123,address:'Wrong address'},{...legacy,id:456}]
  assert.equal(await warehouse.resolveShiprocketBookingPickup(carrier,{pickup_location_id:id},seller,'seller@example.test'),legacy.pickup_location)
  bookingAddress={...address,contactPhone:'9123456789'}
  assert.equal(await warehouse.verifiedShiprocketWarehousePickup(carrier,client.pool,'account',seller,id,id,buildShiprocketWarehousePayload(seller,id,bookingAddress,'seller@example.test'),carrierRows,buildShiprocketWarehousePayload(seller,id,bookingAddress,'seller@example.test',true)),undefined)
  bookingAddress={...address,latitude:'28.6',longitude:'77.2'}
  assert.equal(await warehouse.verifiedShiprocketWarehousePickup(carrier,client.pool,'account',seller,id,id,buildShiprocketWarehousePayload(seller,id,bookingAddress,'seller@example.test'),carrierRows,buildShiprocketWarehousePayload(seller,id,bookingAddress,'seller@example.test',true)),undefined)
  console.log('PASS real-name migration preserves a matching working legacy pickup; edited address/contact/GPS never falls back to an old origin (offline)')
})().then(()=>finish(0)).catch(error=>{console.error(error);finish(1)})
function finish(code){
  client.db=original.db;client.pool.query=original.query;warehouse.scheduleShiprocketWarehouseSync=original.schedule
  for(const restore of restores.reverse())restore()
  void client.pool.end();void warehouse.shiprocketWarehousePool.end()
  void load('models/services/shiprocketIntegration.service').shiprocketBookingLockPool.end()
  setTimeout(()=>process.exit(code),250)
}
