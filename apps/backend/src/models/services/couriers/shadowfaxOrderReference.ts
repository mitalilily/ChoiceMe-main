import { createHash } from 'crypto'
import { legacyShadowfaxOrderId, shadowfaxOrderId } from './shadowfaxPayload'
import { ShadowfaxError } from './shadowfax.service'

type Storage = { query: (sql: string, args: any[]) => Promise<any> }

/** Reserve the real order number when free; qualify only cross-seller collisions. Never re-key old bookings. */
export async function resolveShadowfaxOrderReference(storage: Storage, base: string, sellerId: string, orderNumber: string) {
  const account = createHash('sha256').update(base).digest('hex')
  const readable = shadowfaxOrderId(sellerId, orderNumber)
  const legacy = legacyShadowfaxOrderId(sellerId, orderNumber)
  const previous = await storage.query(`SELECT client_order_id FROM choicemee_shadowfax_bookings
    WHERE account_key=$1 AND client_order_id=$2 AND seller_id=$3`, [account, legacy, sellerId])
  // Includes uncertain/pending reservations: changing format must never bypass retry protection.
  if (previous.rows.length) return legacy
  const existing = async () => {
    const result = await storage.query(`SELECT client_order_id FROM choicemee_shadowfax_order_references
      WHERE account_key=$1 AND seller_id=$2 AND order_number=$3`, [account, sellerId, orderNumber])
    return result.rows[0]?.client_order_id as string | undefined
  }
  const saved = await existing()
  if (saved) return saved
  const suffix = createHash('sha256').update(`${sellerId}:${orderNumber}`).digest('hex').slice(0, 16)
  for (const candidate of [readable, `${readable.slice(0, 80)}-CM-${suffix}`]) {
    const inserted = await storage.query(`INSERT INTO choicemee_shadowfax_order_references
      (account_key,seller_id,order_number,client_order_id)
      SELECT $1,$2,$3,$4 WHERE NOT EXISTS (
        SELECT 1 FROM choicemee_shadowfax_bookings WHERE account_key=$1 AND client_order_id=$4
      ) ON CONFLICT DO NOTHING RETURNING client_order_id`, [account, sellerId, orderNumber, candidate])
    if (inserted.rows.length) return inserted.rows[0].client_order_id as string
    // Another request for this same seller/order may have won the reservation race.
    const concurrent = await existing()
    if (concurrent) return concurrent
  }
  throw new ShadowfaxError('Order reference is already reserved. Reconciliation is required before booking.', 409)
}
