import { pool } from '../models/client'
import { syncB2COrderTrackingById } from '../models/services/shiprocket.service'
import { shadowfaxEnabled } from '../models/services/shadowfaxIntegration.service'

type Dependencies = {
  enabled: () => boolean
  query: (sql: string, args?: any[]) => Promise<{ rows: Record<string, any>[] }>
  sync: (id: string, options: { provider: 'shadowfax'; emitEvents: boolean }) => Promise<any>
}

export function createShadowfaxTrackingPoller(dependencies: Dependencies) {
 let running = false
 return async () => {
  if (!dependencies.enabled() || running) return
  running = true
  try {
    // A callback may race the booking transaction; match it only after the unique live order exists.
    await dependencies.query(`WITH candidates AS (
      SELECT event_key, awb_number FROM choicemee_shadowfax_webhook_inbox
      WHERE environment='production' AND category='tracking' AND disposition='unmatched'
      ORDER BY received_at DESC LIMIT 100
    ), matches AS (
      SELECT c.event_key, (array_agg(o.id))[1] AS order_id FROM candidates c
      JOIN b2c_orders o ON o.awb_number=c.awb_number AND o.integration_type='shadowfax'
      GROUP BY c.event_key HAVING count(*)=1
    ) UPDATE choicemee_shadowfax_webhook_inbox i SET order_id=m.order_id, disposition='pending_tracking'
      FROM matches m WHERE i.event_key=m.event_key`)
    const pending = await dependencies.query(`SELECT order_id FROM (
      SELECT order_id, received_at FROM choicemee_shadowfax_callbacks WHERE processed_at IS NULL
      UNION ALL SELECT order_id, received_at FROM choicemee_shadowfax_webhook_inbox
        WHERE environment='production' AND disposition='pending_tracking' AND order_id IS NOT NULL
    ) pending GROUP BY order_id ORDER BY min(received_at) LIMIT 20`)
    const open = await dependencies.query(`SELECT o.id FROM b2c_orders o
      LEFT JOIN choicemee_shadowfax_tracking_polls p ON p.order_id=o.id
      WHERE o.integration_type='shadowfax' AND o.awb_number IS NOT NULL AND o.awb_number<>''
      AND COALESCE(o.order_status,'') NOT IN ('delivered','cancelled','rto_delivered','lost')
      ORDER BY p.last_attempt_at ASC NULLS FIRST, o.updated_at ASC NULLS FIRST LIMIT 20`)
    const ids: string[] = [...new Set([...pending.rows.map(r => r.order_id), ...open.rows.map(r => r.id)])]
    // Sequential bounded polling avoids bursting the shared courier account rate limit.
    for (const id of ids) {
      try {
        // Fair rotation and cross-process claims: callbacks/candidate/cron must not poll the same order at once.
        const claim = await dependencies.query(`INSERT INTO choicemee_shadowfax_tracking_polls(order_id,last_attempt_at)
          VALUES($1,now()) ON CONFLICT(order_id) DO UPDATE SET last_attempt_at=now()
          WHERE choicemee_shadowfax_tracking_polls.last_attempt_at < now()-interval '2 minutes'
          RETURNING order_id`, [id])
        if (!claim.rows.length) continue
        const cutoff = new Date()
        await dependencies.sync(id, { provider: 'shadowfax', emitEvents: true })
        await dependencies.query(`UPDATE choicemee_shadowfax_callbacks SET processed_at=now()
          WHERE order_id=$1 AND received_at <= $2 AND processed_at IS NULL`, [id, cutoff])
        await dependencies.query(`UPDATE choicemee_shadowfax_webhook_inbox SET processed_at=now(), disposition='processed'
          WHERE order_id=$1 AND environment='production' AND disposition='pending_tracking' AND received_at <= $2`, [id, cutoff])
      } catch { console.warn('[Shadowfax] Tracking reconciliation deferred for an order.') }
    }
  } finally { running = false }
 }
}

export const pollShadowfaxTracking = createShadowfaxTrackingPoller({
  enabled: shadowfaxEnabled,
  query: (sql, args) => pool.query(sql, args),
  sync: syncB2COrderTrackingById,
})
