import { pool } from '../models/client'
import { syncB2COrderTrackingById } from '../models/services/shiprocket.service'
import { shiprocketEnabled } from '../models/services/shiprocketIntegration.service'
let running=false
let cursor=''
export async function pollShiprocketTracking() {
  if(!shiprocketEnabled()||running)return
  running=true
  try {
    const pending=await pool.query('SELECT DISTINCT order_id FROM choicemee_shiprocket_callbacks WHERE processed_at IS NULL LIMIT 20')
    const open=await pool.query(`SELECT id FROM b2c_orders WHERE integration_type='shiprocket' AND awb_number IS NOT NULL AND awb_number<>'' AND coalesce(order_status,'') NOT IN ('delivered','cancelled','rto_delivered','lost') AND id::text>$1 ORDER BY id::text LIMIT 20`,[cursor])
    // Walk the entire queue; unchanged early orders must not starve later ones.
    cursor=open.rows.length?String(open.rows[open.rows.length-1].id):''
    for(const id of [...new Set([...pending.rows.map(r=>r.order_id),...open.rows.map(r=>r.id)])]) {
      try {
        const cutoff=new Date()
        await syncB2COrderTrackingById(id,{provider:'shiprocket',emitEvents:true})
        await pool.query('UPDATE choicemee_shiprocket_callbacks SET processed_at=now() WHERE order_id=$1 AND received_at<=$2 AND processed_at IS NULL',[id,cutoff])
      }catch{console.warn('[Shiprocket] Tracking reconciliation deferred for an order.')}
    }
  }finally{running=false}
}
