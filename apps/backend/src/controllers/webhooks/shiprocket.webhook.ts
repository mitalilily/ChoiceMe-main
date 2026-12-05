import { Request,Response } from 'express'
import { createHash,timingSafeEqual } from 'crypto'
import { and,eq } from 'drizzle-orm'
import { db,pool } from '../../models/client'
import { b2c_orders } from '../../models/schema/b2cOrders'
import { getShiprocketConfig } from '../../models/services/shiprocketIntegration.service'
import { pollShiprocketTracking } from '../../crons/shiprocketTracking'
export async function shiprocketWebhookHandler(req:Request,res:Response) {
  try {
    const secret=(await getShiprocketConfig()).webhookSecret||'',supplied=req.get('x-api-key')||''
    if(!secret)return res.status(503).json({success:false,message:'Carrier callbacks are not configured.'})
    const a=Buffer.from(secret),b=Buffer.from(supplied)
    if(a.length!==b.length||!timingSafeEqual(a,b))return res.status(401).json({success:false})
    const number=String(req.body?.awb||'')
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(number))return res.status(400).json({success:false})
    const orders=await db.select({id:b2c_orders.id}).from(b2c_orders).where(and(eq(b2c_orders.awb_number,number),eq(b2c_orders.integration_type,'shiprocket'))).limit(2)
    if(!orders.length)return res.json({success:true,ignored:true})
    if(orders.length!==1)return res.status(409).json({success:false})
    const key=createHash('sha256').update(`${orders[0].id}:${req.body.current_status_id}:${req.body.current_timestamp}`).digest('hex')
    await pool.query('INSERT INTO choicemee_shiprocket_callbacks(event_key,order_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[key,orders[0].id])
    // Callback is only a reconciliation hint; authenticated carrier tracking owns all state changes.
    res.json({success:true})
    setImmediate(()=>{pollShiprocketTracking().catch(()=>console.warn('[Shiprocket] Callback queued for reconciliation.'))})
    return
  }catch{return res.status(503).json({success:false,message:'Callback storage unavailable.'})}
}
