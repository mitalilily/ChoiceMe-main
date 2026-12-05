import assert from 'node:assert/strict'
import { SHIPROCKET_ENDPOINTS } from '../models/services/couriers/shiprocketEndpoints'
import { ShiprocketApiService, ShiprocketError } from '../models/services/couriers/shiprocketApi.service'
import { buildShiprocketPayload, normalizeShiprocketTracking, shiprocketReference } from '../models/services/couriers/shiprocketPayload'
import { shiprocketStep, shiprocketBookingLockPool } from '../models/services/shiprocketIntegration.service'
import { pool } from '../models/client'
let checks=0
const check=async(name:string,fn:()=>any)=>{await fn();checks++;console.log(`PASS ${name}`)}
const requests:any[]=[]
let error:any=null
const transport:any={request:async(input:any)=>{requests.push(input);if(error)throw error;return {data:input.url.endsWith('/auth/login')?{token:'mock-auth-token'}:{success:true}}}}
const service=new ShiprocketApiService({token:'mock-api-token'},transport)
async function main(){
  await check('complete registry has 93 independently addressable documented variants',()=>{
    assert.equal(SHIPROCKET_ENDPOINTS.length,93)
    assert.equal(new Set(SHIPROCKET_ENDPOINTS.map(e=>e.id)).size,93)
  })
  for(const spec of SHIPROCKET_ENDPOINTS){await check(`endpoint ${spec.id}`,async()=>{
    const path=Object.fromEntries([...spec.path.matchAll(/\{([^}]+)\}/g)].map(m=>[m[1],'12345']))
    const before=requests.length
    await service.invoke(spec.id,{path,query:{page:1},body:{test:true},...(spec.multipart?{file:{buffer:Buffer.from('sku,name\nA,Test'),name:'test.csv'}}:{})})
    if(spec.id==='authentication-api-generate-token')return
    const call=requests[requests.length-1]
    assert.equal(requests.length,before+1)
    assert.equal(call.method,spec.method)
    assert.equal(call.url,`${spec.origin}${spec.path.replace(/\{[^}]+\}/g,'12345')}`)
    assert.equal(call.headers.Authorization,'Bearer mock-api-token')
    assert.equal(call.maxRedirects,0)
    assert.equal(call.timeout,25000)
    if(spec.multipart)assert.ok(call.data instanceof FormData)
  })}
  await check('unknown operations, malformed paths and invalid uploads fail before transport',async()=>{
    const before=requests.length
    await assert.rejects(service.invoke('https://attacker.example/'),(e:any)=>e.statusCode===404)
    await assert.rejects(service.track('../other-account'),(e:any)=>e.statusCode===400)
    await assert.rejects(service.invoke('products-bulk-import-products',{file:{buffer:Buffer.from('bad'),name:'malware.exe'}}),(e:any)=>e.statusCode===400)
    assert.equal(requests.length,before)
  })
  await check('authentication cached across instances; concurrent logins share one exchange',async()=>{
    const before=requests.length
    await Promise.all([new ShiprocketApiService({email:'api@example.test',password:'mock-password'},transport).authorization(),new ShiprocketApiService({email:'api@example.test',password:'mock-password'},transport).authorization()])
    assert.equal(requests.length,before+1)
  })
  await check('HTTP 200 business failure is not accepted; ambiguous mutations never retry or expose secrets',async()=>{
    const failing:any={request:async()=>({data:{success:false,errors:{order:'Invalid'}}})}
    await assert.rejects(new ShiprocketApiService({token:'secret'},failing).couriers(),(e:any)=>e.statusCode===422)
    const before=requests.length
    error={code:'ETIMEDOUT',config:{headers:{Authorization:'secret'},data:'private'}}
    await assert.rejects(service.invoke('create-or-update-order-create-custom-order',{body:{}}),(e:any)=>e.ambiguous===true && !JSON.stringify(e).includes('secret'))
    error=null
    assert.equal(requests.length,before+1)
  })
  await check('revoked authentication refreshes safe reads once but never replays writes',async()=>{
    let logins=0,reads=0,writes=0
    const http:any={request:async(call:any)=>{
      if(call.url.endsWith('/auth/login'))return {data:{token:`refresh-token-${++logins}`}}
      if(call.method==='GET'&&++reads===2)return {data:{courier_data:[]}}
      if(call.method!=='GET')writes++
      throw {response:{status:401},config:{headers:{Authorization:'private'}}}
    }}
    const adapter=new ShiprocketApiService({email:'refresh@example.test',password:'mock-password'},http)
    await adapter.couriers();assert.equal(logins,2);assert.equal(reads,2)
    await assert.rejects(adapter.invoke('create-or-update-order-create-custom-order',{body:{}}),(e:any)=>e.statusCode===401)
    assert.equal(writes,1)
  })
  const params:any={order_number:'TEST-ORDER',order_date:'2026-12-05',order_amount:500,payment_type:'cod',package_weight:500,package_length:20,package_breadth:10,package_height:10,
    consignee:{name:'Buyer',phone:'9999999999',address:'Test customer street',city:'Delhi',state:'Delhi',pincode:'110001'},pickup:{warehouse_name:'Warehouse',phone:'9888888888',address:'Warehouse street',city:'Delhi',state:'Delhi',pincode:'110004'},order_items:[{name:'Product',sku:'SKU',qty:2,price:250}]}
  await check('forward/reverse payloads preserve kilograms, seller identity, contact, payment mode and dimensions',()=>{
    const payload=buildShiprocketPayload(params,'seller-a','seller@example.test','CM-warehouse')
    assert.equal(payload.weight,0.5);assert.equal(payload.payment_method,'COD');assert.equal(payload.billing_phone,'9999999999');assert.equal(payload.pickup_location,'CM-warehouse')
    assert.equal(buildShiprocketPayload({...params,order_date:new Date('2026-12-05')},'seller-a','seller@example.test','CM-warehouse').order_date,'2026-12-05 00:00:00')
    const reverse=buildShiprocketPayload(params,'seller-a','seller@example.test','',true)
    assert.equal(reverse.pickup_phone,'9888888888');assert.equal(reverse.shipping_phone,'9999999999');assert.equal(reverse.payment_method,'Prepaid')
    assert.notEqual(shiprocketReference('seller-a','123'),shiprocketReference('seller-b','123'))
    for(const broken of [{...params,order_items:[]},{...params,package_weight:0},{...params,package_height:0},{...params,consignee:{...params.consignee,pincode:'invalid'}}])assert.throws(()=>buildShiprocketPayload(broken,'seller','seller@example.test','pickup'))
  })
  await check('destination-hub and unknown tracking events never become delivered',()=>{
    assert.equal(normalizeShiprocketTracking({tracking_data:{shipment_status:38}}).status,'in_transit')
    assert.equal(normalizeShiprocketTracking({tracking_data:{shipment_status:98765}}).status,undefined)
    assert.equal(normalizeShiprocketTracking({tracking_data:{shipment_status:7}}).status,'delivered')
    assert.equal(normalizeShiprocketTracking({tracking_data:{shipment_status:8}}).status,'cancelled')
  })
  await check('durable operation replay and uncertain retry protection survive adapter recreation',async()=>{
    let row:any=null,calls=0
    const storage:any={query:async(sql:string,args:any[])=>{
      if(sql.startsWith('INSERT')){if(row)return {rowCount:0};row={payload_hash:args[3],state:'pending'};return {rowCount:1}}
      if(sql.startsWith('SELECT'))return {rows:[row]}
      if(sql.includes("state='confirmed'")){row.state='confirmed';row.result=args[3]}
      if(sql.includes("state='uncertain'"))row.state='uncertain'
      return {rowCount:1}
    }}
    const run=async()=>{calls++;return {awb:'TEST'}}
    await shiprocketStep(service,'ref','awb',{courier:1},run,x=>x,storage)
    await shiprocketStep(service,'ref','awb',{courier:1},run,x=>x,storage)
    assert.equal(calls,1)
    await assert.rejects(shiprocketStep(service,'ref','awb',{courier:2},run,x=>x,storage),(e:any)=>e.statusCode===409)
    row=null
    await assert.rejects(shiprocketStep(service,'uncertain','awb',{},async()=>{throw new ShiprocketError('timeout',502,true)},x=>x,storage))
    await assert.rejects(shiprocketStep(service,'uncertain','awb',{},run,x=>x,storage),(e:any)=>e.statusCode===409)
  })
  assert.equal(shiprocketBookingLockPool.options.max,2)
  assert.equal(shiprocketBookingLockPool.totalCount,0)
  console.log(`Shiprocket: ${checks} contract/safety groups passed. No live requests or shipments.`)
}
main().then(()=>{void pool.end();void shiprocketBookingLockPool.end();setTimeout(()=>process.exit(0),200)}).catch(e=>{console.error(e);process.exit(1)})
