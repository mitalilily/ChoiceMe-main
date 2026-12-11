// Real database types/constraints, fake carrier, one transaction always rolled back.
const assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
const load=name=>require(path.join(backend,`dist/${name}`))
const {pool}=load('models/client'),wh=load('models/services/shiprocketWarehouse.service')
const {shiprocketBookingLockPool}=load('models/services/shiprocketIntegration.service')
const {shiprocketAccountKey}=load('models/services/couriers/shiprocketApi.service')
const {isolatedShiprocketPickup}=load('models/services/couriers/shiprocketWarehousePayload')
;(async()=>{
 const storage=await pool.connect()
 try{
  await storage.query('BEGIN')
  const seller=randomUUID(),other=randomUUID(),warehouse=randomUUID(),otherWarehouse=randomUUID()
  const service={config:{token:`offline-${randomUUID()}`},invoke:async(operation,input)=>{
   if(operation==='pickup-addresses-get-all-pickup-locations')return {data:{shipping_address:[...remote]}}
   assert.equal(operation,'pickup-addresses-add-a-new-pickup-location');posts++
   const id=1000+posts;remote.push({...input.body,id});return {success:true,pickup_id:id,address:{pickup_code:input.body.pickup_location,id}}
  }}
  const account=shiprocketAccountKey(service.config),remote=[];let posts=0
  const payload={pickup_location:`Contract-${randomUUID().slice(0,8)}`,name:'Contract Warehouse',email:'test@example.test',phone:'9876543210',address:'House 42 Real Street',address_2:'',city:'Delhi',state:'Delhi',country:'India',pin_code:'110004'}
  const first=await wh.ensureShiprocketWarehouseRegistration(service,storage,account,seller,warehouse,warehouse,payload,remote)
  assert.equal(first.pickup_location,payload.pickup_location)
  const second=await wh.ensureShiprocketWarehouseRegistration(service,storage,account,other,otherWarehouse,otherWarehouse,payload,remote)
  assert.equal(second.pickup_location,isolatedShiprocketPickup(other,otherWarehouse,payload).pickup_location)
  assert.notEqual(first.remote_id,second.remote_id)
  const edited={...payload,phone:'9123456789'}
  const changed=await wh.ensureShiprocketWarehouseRegistration(service,storage,account,seller,warehouse,warehouse,edited,remote)
  assert.equal(changed.pickup_location,isolatedShiprocketPickup(seller,warehouse,edited).pickup_location)
  assert.equal(remote[0].phone,payload.phone)
  assert.equal((await wh.ensureShiprocketWarehouseRegistration(service,storage,account,seller,warehouse,warehouse,edited,remote)).created,false)
  assert.equal(posts,3)
  const mapping=(await storage.query('SELECT * FROM choicemee_shiprocket_warehouses WHERE account_key=$1 AND warehouse_key=$2',[account,warehouse])).rows[0]
  assert.equal(mapping.remote_id,changed.remote_id);assert.equal(mapping.state,'confirmed')
  console.log('PASS real DB: same-name seller isolation, edited pickup version, read-back, durable replay and current mapping; fake carrier only')
 }finally{await storage.query('ROLLBACK');storage.release()}
})().then(()=>finish(0)).catch(error=>{console.error(error.message);finish(1)})
function finish(code){void pool.end();void wh.shiprocketWarehousePool.end();void shiprocketBookingLockPool.end();setTimeout(()=>process.exit(code),250)}
