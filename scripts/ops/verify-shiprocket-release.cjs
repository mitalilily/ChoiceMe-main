// Authenticated, non-mutating release verification. Does not create carrier shipments.
const assert=require('node:assert/strict'),fs=require('fs'),{createRequire}=require('node:module')
const req=createRequire('/opt/choicemee/source/apps/backend/package.json')
Object.assign(process.env,req('dotenv').parse(fs.readFileSync('/opt/choicemee/shared/backend.env')))
const {Client}=req('pg'),jwt=req('jsonwebtoken')
const base=process.env.BASE_URL||'https://api.choicemee.in'
const client=new Client({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},connectionTimeoutMillis:10000,statement_timeout:15000})
;(async()=>{try{
  await client.connect()
  const {rows:users}=await client.query("SELECT id,role FROM users WHERE role IN ('admin','user','customer')")
  const admin=users.find(u=>u.role==='admin'),seller=users.find(u=>u.role!=='admin');assert.ok(admin&&seller)
  const call=async(path,user=admin,body,method='POST')=>fetch(`${base}/api/admin/couriers/shiprocket${path}`,{method,headers:{'Content-Type':'application/json',...(user?{Authorization:'Bearer '+jwt.sign({sub:user.id,role:user.role},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'5m'})}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(35000)})
  assert.equal((await call('/operations',null,undefined,'GET')).status,401)
  assert.equal((await call('/operations',seller,undefined,'GET')).status,403)
  assert.equal((await call('/warehouses/status',seller,undefined,'GET')).status,403)
  assert.equal((await call('/warehouses/sync',seller,{})).status,403)
  const warehouseStatus=await call('/warehouses/status',admin,undefined,'GET');assert.equal(warehouseStatus.status,200)
  const warehouses=await warehouseStatus.json();assert.ok(Number.isSafeInteger(warehouses.data.total));assert.equal(warehouses.data.warehouses.length,warehouses.data.total)
  const response=await call('/operations',admin,undefined,'GET');assert.equal(response.status,200)
  const {data:operations}=await response.json();assert.equal(operations.length,93);assert.equal(new Set(operations.map(o=>o.id)).size,93)
  assert.equal((await call('/operations/create-or-update-order-create-custom-order',admin,{body:{}})).status,400)
  const config=await call('/configuration',admin,undefined,'GET');assert.equal(config.status,200)
  const {data}=await config.json();for(const key of ['password','token','apiKey','webhookSecret'])assert.equal(key in data,false)
  assert.equal((await call('/configuration',seller,{email:'test@example.test',password:'not-a-password'},'PUT')).status,403)
  assert.equal((await call('/configuration',admin,{apiBase:'https://attacker.example'},'PUT')).status,400)
  const {rows:[otherOrder]}=await client.query('SELECT id FROM b2c_orders WHERE user_id<>$1 LIMIT 1',[seller.id])
  if(otherOrder){
    const attempt=await fetch(`${base}/api/ndr/reattempt`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({sub:seller.id,role:seller.role},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'5m'})},body:JSON.stringify({orderId:otherOrder.id,nextAttemptDate:'2026-12-10'}),signal:AbortSignal.timeout(15000)})
    assert.equal(attempt.status,404,'NDR actions must not cross seller ownership')
  }
  const hook=await fetch(`${base}/api/webhooks/carrier-events`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({awb:'QA-UNKNOWN'}),signal:AbortSignal.timeout(15000)})
  assert.ok([401,503].includes(hook.status))
  if(data.configured){
    for(const operation of ['couriers-list-of-couriers','account-get-wallet-balance','pickup-addresses-get-all-pickup-locations','channels-get-integrated-channel-details']){
      const r=await call(`/operations/${operation}`,admin,{});assert.equal(r.status,200,operation);await r.arrayBuffer();console.log('PASS authenticated read '+operation)
    }
    const r=await call('/operations/couriers-check-courier-serviceability',admin,{query:{pickup_postcode:110004,delivery_postcode:110011,cod:0,weight:0.5,declared_value:500}})
    assert.equal(r.status,200);const quote=await r.json();assert.ok(Array.isArray(quote.data?.data?.available_courier_companies));console.log('PASS live serviceability/rates with saved credentials')
    const {rows:[catalog]}=await client.query('SELECT count(*)::int AS count FROM couriers WHERE "serviceProvider"=$1',['shiprocket']);assert.ok(catalog.count>0)
    console.log('PASS Shiprocket catalog count '+catalog.count)
  }
  console.log('PASS 93 API variants, admin/seller authorization, mutation confirmation, credentials redaction and fail-closed webhook authentication')
}finally{void client.end().catch(()=>{})}})().then(()=>setTimeout(()=>process.exit(0),250)).catch(e=>{console.error(e.message);setTimeout(()=>process.exit(1),250)})
