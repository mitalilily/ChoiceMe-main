import { createHash } from 'crypto'
import { eq, sql } from 'drizzle-orm'
import { Pool } from 'pg'
import { db, pool } from '../client'
import { courierCredentials } from '../schema/courierCredentials'
import { couriers } from '../schema/couriers'
import { ShiprocketApiService, ShiprocketConfig, ShiprocketError, shiprocketAccountKey } from './couriers/shiprocketApi.service'
import { buildShiprocketPayload, shiprocketReference } from './couriers/shiprocketPayload'
export const shiprocketEnabled = () => process.env.SHIPROCKET_ENABLED !== 'false'
export const shiprocketBookingLockPool = new Pool({ ...pool.options, max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000, allowExitOnIdle: true })
shiprocketBookingLockPool.on('error', () => console.warn('[Shiprocket] Booking lock connection interrupted.'))
export async function getShiprocketConfig(): Promise<ShiprocketConfig> {
  const [row] = await db.select().from(courierCredentials).where(eq(courierCredentials.provider,'shiprocket')).limit(1)
  return { email: row?.username || process.env.SHIPROCKET_EMAIL, password: row?.password || process.env.SHIPROCKET_PASSWORD,
    token: row?.apiKey || process.env.SHIPROCKET_API_TOKEN, webhookSecret: row?.webhookSecret || process.env.SHIPROCKET_WEBHOOK_SECRET }
}
export async function getShiprocketService(liveBooking = false) {
  if (liveBooking && !shiprocketEnabled()) throw new ShiprocketError('Shiprocket booking is disabled by the server operator.',503)
  const config = await getShiprocketConfig()
  if (!config.token && !(config.email && config.password)) throw new ShiprocketError('Shiprocket credentials are not configured.',503)
  return new ShiprocketApiService(config)
}
export async function syncShiprocketCouriers() {
  const service = await getShiprocketService()
  const result = await service.couriers()
  const rows = result.courier_data
  if (!Array.isArray(rows)) throw new ShiprocketError('Shiprocket returned an invalid courier catalog.')
  const catalog = new Map<number, {id:number;name:string;serviceProvider:string;businessType:('b2c')[];isEnabled:boolean}>()
  for (const row of rows) {
    const id=Number(row.id),name=String(row.name||'').trim()
    if (!Number.isSafeInteger(id)||id<=0||!name) continue
    // Retain admin enable/disable decisions and existing rates on subsequent syncs.
    catalog.set(id,{id,name:name.slice(0,100),serviceProvider:'shiprocket',businessType:['b2c'],isEnabled:true})
  }
  if(catalog.size)await db.insert(couriers).values([...catalog.values()]).onConflictDoUpdate({target:[couriers.id,couriers.serviceProvider],set:{name:sql`excluded.name`,updatedAt:new Date()}})
  return {synced:catalog.size}
}
export async function shiprocketStep(service: ShiprocketApiService, reference: string, step: string, payload: any, run:()=>Promise<any>, summary:(result:any)=>any, storage:any=pool) {
  const account=shiprocketAccountKey(service.config),hash=createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  const inserted=await storage.query(`INSERT INTO choicemee_shiprocket_operations(account_key,reference,step,payload_hash,state) VALUES($1,$2,$3,$4,'pending') ON CONFLICT DO NOTHING RETURNING reference`,[account,reference,step,hash])
  if (!inserted.rowCount) {
    const {rows:[row]}=await storage.query('SELECT payload_hash,state,result FROM choicemee_shiprocket_operations WHERE account_key=$1 AND reference=$2 AND step=$3',[account,reference,step])
    if(row?.payload_hash!==hash) throw new ShiprocketError('Carrier operation already reserved with different details. Reconcile it before changing the booking.',409)
    if(row?.state==='confirmed')return row.result
    throw new ShiprocketError('Carrier operation is pending or uncertain. Reconcile it before retrying; automatic duplicate shipment creation is blocked.',409)
  }
  try {
    const result=summary(await run())
    await storage.query("UPDATE choicemee_shiprocket_operations SET state='confirmed',result=$4,updated_at=now() WHERE account_key=$1 AND reference=$2 AND step=$3",[account,reference,step,result])
    return result
  } catch(error) {
    if(error instanceof ShiprocketError && !error.ambiguous && error.statusCode<500) await storage.query("DELETE FROM choicemee_shiprocket_operations WHERE account_key=$1 AND reference=$2 AND step=$3 AND state='pending'",[account,reference,step])
    else await storage.query("UPDATE choicemee_shiprocket_operations SET state='uncertain',updated_at=now() WHERE account_key=$1 AND reference=$2 AND step=$3",[account,reference,step])
    throw error
  }
}
export async function placeShiprocketBooking(params:any,seller:string,email:string) {
  const service=await getShiprocketService(true),reverse=params.payment_type==='reverse'||params.isReverse
  const reference=shiprocketReference(seller,params.order_number)
  // Validate the complete booking before even registering a remote pickup address.
  buildShiprocketPayload(params,seller,email,'validated-pickup',reverse)
  let pickupName=''
  if(!reverse) {
    const p=params.pickup||{}
    const payload={pickup_location:`CM${createHash('sha256').update(`${seller}:${JSON.stringify(p)}`).digest('hex').slice(0,30)}`,name:p.name||p.warehouse_name,email:p.email||email,phone:p.phone,address:String(p.address||'').slice(0,80),address_2:String(p.address||'').slice(80),city:p.city,state:p.state,country:'India',pin_code:p.pincode}
    const existing=await service.invoke('pickup-addresses-get-all-pickup-locations')
    if(!(existing?.data?.shipping_address||[]).some((r:any)=>r.pickup_location===payload.pickup_location)) {
      await shiprocketStep(service,payload.pickup_location,'pickup-address',payload,()=>service.invoke('pickup-addresses-add-a-new-pickup-location',{body:payload}),()=>({saved:true}))
    }
    pickupName=payload.pickup_location
  }
  const payload=buildShiprocketPayload(params,seller,email,pickupName,reverse)
  const created=await shiprocketStep(service,reference,'order',payload,
    ()=>service.invoke(reverse?'return-exchange-orders-create-a-return-order':'create-or-update-order-create-custom-order',{body:payload}),r=>{
      if(!r.order_id||!r.shipment_id)throw new ShiprocketError('Shiprocket order response lacks identifiers.',502,true)
      return {order_id:r.order_id,shipment_id:r.shipment_id}
    })
  const assignment={shipment_id:created.shipment_id,courier_id:Number(params.courier_id),...(reverse?{is_return:1}:{})}
  const assigned=await shiprocketStep(service,reference,'awb',assignment,
    ()=>service.invoke('couriers-generate-awb-for-shipment',{body:assignment}),r=>{
      const data=r?.response?.data
      if(Number(r.awb_assign_status)!==1||!data?.awb_code)throw new ShiprocketError('Shiprocket AWB assignment was not confirmed. Reconcile the carrier shipment before retrying.',502,true)
      return {awb_number:String(data.awb_code),courier_name:data.courier_name||'Shiprocket'}
    })
  let label:string|undefined
  try { await shiprocketStep(service,reference,'pickup',{shipment_id:[created.shipment_id]},()=>service.invoke('couriers-request-for-shipment-pickup',{body:{shipment_id:[created.shipment_id]}}),r=>{
    if(Number(r.pickup_status)!==1)throw new ShiprocketError('Pickup request was not confirmed.',502,true)
    return {scheduled:true}
  }) } catch { console.warn('[Shiprocket] AWB booked; pickup scheduling needs reconciliation. Do not rebook the order.') }
  if(!reverse)try{const r=await service.invoke('labels-manifests-invoice-generate-label',{body:{shipment_id:[created.shipment_id]}});label=r.label_url}catch{console.warn('[Shiprocket] AWB booked; label can be regenerated.')}
  return {...created,...assigned,label}
}
