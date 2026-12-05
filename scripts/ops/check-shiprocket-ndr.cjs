// Offline controller contract: mock carrier and storage; no DB/network calls.
const assert=require('node:assert/strict'),path=require('node:path'),{createRequire}=require('node:module')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
process.env.DATABASE_URL='postgresql://test:test@127.0.0.1:1/test'
const req=createRequire(path.join(backend,'package.json'))
;(async()=>{

    const client=req(path.join(backend,'dist/models/client')),integration=req(path.join(backend,'dist/models/services/shiprocketIntegration.service')),ndr=req(path.join(backend,'dist/models/services/ndr.service'))
    const handlers=req(path.join(backend,'dist/controllers/ndrActions.controller')),tables=req(path.join(backend,'dist/models/schema/b2cOrders'))
    const original={db:client.db,service:integration.getShiprocketService,record:ndr.recordNdrEvent}
    const calls=[],events=[]
    const owned={id:'owned-order',user_id:'seller-a',order_status:'ndr',awb_number:'OWNED-AWB',integration_type:'shiprocket',buyer_name:'Buyer',pincode:'110001'}
    let found=true
    client.db={select:()=>{let rows=[];const chain={from:(table)=>{rows=table===tables.b2c_orders?(found?[owned]:[]):[{status:'ndr',attempt_no:'1'}];return chain},where:()=>chain,orderBy:()=>chain,limit:async()=>rows,then:(resolve)=>Promise.resolve(rows).then(resolve)};return chain}}
    integration.getShiprocketService=async()=>({invoke:async(id,input)=>{calls.push({id,input});return {status:'Data Updated Sucessfully'}}})
    ndr.recordNdrEvent=async(event)=>{events.push(event)}
    const call=async(handler,body)=>{let status=200,result;const res={status:(code)=>{status=code;return res},json:(value)=>{result=value;return res}};await handler({user:{sub:'seller-a'},body:{orderId:owned.id,awb:'FOREIGN-AWB',...body}},res);return {status,result}}
    try{
      assert.equal((await call(handlers.ndrReattemptController,{nextAttemptDate:'2026-12-10',comments:'Reattempt'})).status,200)
      assert.equal(calls[0].input.path.awb,'OWNED-AWB');assert.equal(calls[0].input.body.deferred_date,'2026-12-10')
      assert.equal((await call(handlers.ndrChangeAddressController,{address_1:'Corrected street'})).status,200)
      assert.equal(calls[1].input.body.address1,'Corrected street')
      assert.equal((await call(handlers.ndrChangePhoneController,{phone:'9999988888'})).status,200)
      assert.equal(calls[2].input.body.phone,'9999988888');assert.equal(events.length,3)
      assert.equal((await call(handlers.ndrChangeAddressController,{address_1:'Street',pincode:'110002'})).status,422)
      found=false
      assert.equal((await call(handlers.ndrReattemptController,{nextAttemptDate:'2026-12-10'})).status,404)
      assert.equal(calls.length,3)
    }finally{client.db=original.db;integration.getShiprocketService=original.service;ndr.recordNdrEvent=original.record}

console.log('PASS seller NDR ownership, field mapping, action history and unsupported edit rejection (offline)')
const webhook=req(path.join(backend,'dist/models/services/webhookProcessor')),shopify=req(path.join(backend,'dist/models/services/shopify.service'))
const previous={db:client.db,service:integration.getShiprocketService,refund:webhook.applyCancellationRefundOnce,shopify:shopify.syncShopifyStatusForLocalOrder}
let refunds=0
const shipment={id:'cancel-test',user_id:'seller-a',order_number:'TEST-CANCEL',awb_number:'TEST-AWB',integration_type:'shiprocket',order_status:'booked',freight_charges:'70',cod_charges:'40',other_charges:'0',insurance_charge:'0'}
const storage={select:()=>{const chain={from:()=>chain,where:()=>chain,limit:async()=>[{...shipment}],for:async()=>[{...shipment}]};return chain},update:()=>({set:values=>({where:async()=>{Object.assign(shipment,values)}})})}
storage.transaction=async fn=>fn(storage)
try{
  client.db=storage
  integration.getShiprocketService=async()=>({track:async()=>({tracking_data:{shipment_status:8,shipment_track:[],shipment_track_activities:[]}})})
  webhook.applyCancellationRefundOnce=async(_tx,full,source)=>{assert.equal(full.freight_charges,'70');assert.equal(source,'shiprocket_tracking_confirmed');refunds++;return 70}
  shopify.syncShopifyStatusForLocalOrder=async()=>{}
  const {syncB2COrderTrackingById}=req(path.join(backend,'dist/models/services/shiprocket.service'))
  await syncB2COrderTrackingById(shipment.id,{provider:'shiprocket',emitEvents:false})
  assert.equal(shipment.order_status,'cancelled');assert.equal(refunds,1)
  await syncB2COrderTrackingById(shipment.id,{provider:'shiprocket',emitEvents:false})
  assert.equal(refunds,1)
  console.log('PASS confirmed cancellation reconciles once using full financial order; repeat polling does not refund again (offline)')
}finally{client.db=previous.db;integration.getShiprocketService=previous.service;webhook.applyCancellationRefundOnce=previous.refund;shopify.syncShopifyStatusForLocalOrder=previous.shopify}
const {pool}=req(path.join(backend,'dist/models/client'))
void pool.end()
})().then(()=>setTimeout(()=>process.exit(0),250)).catch(error=>{console.error(error.message);setTimeout(()=>process.exit(1),250)})
