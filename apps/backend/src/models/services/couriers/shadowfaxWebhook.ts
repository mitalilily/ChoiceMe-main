import { createHash, timingSafeEqual } from 'crypto'

export type ShadowfaxWebhookEnvironment = 'production' | 'staging'
export type ShadowfaxWebhookEvent = {
  event_key: string
  awb_number: string | null
  category: 'tracking' | 'invoice' | 'unclassified'
  payload: Record<string, any>
}

type Environment = Record<string, string | undefined>

export function shadowfaxWebhookBasicCredentials(environment: ShadowfaxWebhookEnvironment, env: Environment = process.env) {
  const prefix = environment === 'staging' ? 'SHADOWFAX_STAGING_WEBHOOK' : 'SHADOWFAX_WEBHOOK'
  const username = env[`${prefix}_USERNAME`] || ''
  const password = env[`${prefix}_PASSWORD`] || ''
  return { username, password, configured: !!username && !!password && !/[\r\n:]/.test(username) && !/[\r\n]/.test(password) }
}

const equal = (left: string, right: string) => timingSafeEqual(
  createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest(),
)

export function authenticateShadowfaxWebhook(
  environment: ShadowfaxWebhookEnvironment,
  authorization: string,
  legacyHeader: string,
  legacySecret: string,
  env: Environment = process.env,
) {
  const credentials = shadowfaxWebhookBasicCredentials(environment, env)
  const match = authorization.length <= 2048 ? /^Basic\s+([A-Za-z0-9+/]+={0,2})$/i.exec(authorization) : null
  const expected = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')
  const basic = credentials.configured && !!match && equal(match[1], expected)
  // Retain existing production registrations, but never accept their secret on staging.
  const legacyConfigured = environment === 'production' && !!legacySecret
  const legacy = !authorization && legacyConfigured && legacyHeader.length <= 2048 && equal(legacyHeader, legacySecret)
  return { configured: credentials.configured || legacyConfigured, valid: basic || legacy }
}

// Keep operational payloads in the private inbox, never credentials/OTP values or request headers.
const sensitiveKey = /^(authorization|password|api_?key|api_?token|access_?token|refresh_?token|secret|webhook_?secret|pickup_?otp)$/i
function canonicalValue(value: any, depth = 0): any {
  if (depth > 20) throw new Error('Webhook payload is too deeply nested.')
  if (Array.isArray(value)) return value.map(item => canonicalValue(item, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => !sensitiveKey.test(key)).map(key => [key, canonicalValue(value[key], depth + 1)]))
  return value
}

export function normalizeShadowfaxWebhooks(body: any, environment: ShadowfaxWebhookEnvironment): ShadowfaxWebhookEvent[] {
  const items = Array.isArray(body) ? body : [body]
  if (!items.length || items.length > 100) throw new Error('Provide 1–100 webhook events.')
  return items.map(input => {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) {
      throw new Error('A non-empty JSON event is required.')
    }
    const payload = canonicalValue(input)
    const rawAwb = payload.awb_number
    if (rawAwb != null && (typeof rawAwb !== 'string' && typeof rawAwb !== 'number')) throw new Error('Invalid awb_number.')
    const number = rawAwb == null ? '' : String(rawAwb).trim()
    if (number && !/^[a-zA-Z0-9]{1,100}$/.test(number)) throw new Error('Invalid awb_number.')
    const declared = String(payload.webhook_type || payload.callback_type || payload.event_type || payload.type || '').toLowerCase()
    const trackingSignal = payload.event || payload.status_id || payload.status
    const invoice = declared.includes('invoice') || (!trackingSignal && ['invoice_number', 'invoice_no', 'invoice_id', 'invoice_url', 'invoice_details', 'invoice_data']
      .some(key => payload[key] != null))
    const category = invoice ? 'invoice' : number ? 'tracking' : 'unclassified'
    // Both the default `event` code and account-specific `status_id` remain intact.
    const event_key = createHash('sha256').update(`${environment}:${JSON.stringify(payload)}`).digest('hex')
    return { event_key, awb_number: number || null, category, payload }
  })
}

/** One durable write, including batches; staging and invoice events cannot enter tracking. */
export async function storeShadowfaxWebhooks(
  storage: { query: (sql: string, args: any[]) => Promise<any> },
  environment: ShadowfaxWebhookEnvironment,
  events: ShadowfaxWebhookEvent[],
) {
  const result = await storage.query(`INSERT INTO choicemee_shadowfax_webhook_inbox
    (event_key, environment, category, awb_number, order_id, disposition, payload)
    SELECT e.event_key, $2, e.category, e.awb_number,
      CASE WHEN $2='production' AND e.category='tracking' AND cardinality(m.ids)=1 THEN m.ids[1] END,
      CASE WHEN $2='staging' THEN 'staged'
        WHEN e.category<>'tracking' THEN 'needs_review'
        WHEN cardinality(m.ids)=1 THEN 'pending_tracking'
        WHEN cardinality(m.ids)>1 THEN 'ambiguous' ELSE 'unmatched' END,
      e.payload
    FROM jsonb_to_recordset($1::jsonb) AS e(event_key text, awb_number text, category text, payload jsonb)
    LEFT JOIN LATERAL (
      SELECT array_agg(matched.id) AS ids FROM (
        SELECT id FROM b2c_orders WHERE $2='production' AND e.category='tracking'
          AND awb_number=e.awb_number AND integration_type='shadowfax' LIMIT 2
      ) matched
    ) m ON true
    ON CONFLICT (event_key) DO NOTHING RETURNING disposition`, [JSON.stringify(events), environment])
  return { inserted: result.rows.length, pending: result.rows.some((row: any) => row.disposition === 'pending_tracking') }
}
