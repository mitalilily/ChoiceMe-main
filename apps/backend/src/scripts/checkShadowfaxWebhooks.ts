import assert from 'node:assert/strict'
import express from 'express'
import { createShadowfaxWebhookHandler } from '../controllers/webhooks/shadowfax.webhook'
import { authenticateShadowfaxWebhook, normalizeShadowfaxWebhooks, shadowfaxWebhookBasicCredentials,
  storeShadowfaxWebhooks } from '../models/services/couriers/shadowfaxWebhook'
import { pool } from '../models/client'
import { shadowfaxBookingLockPool } from '../models/services/shadowfaxIntegration.service'
import { createShadowfaxTrackingPoller } from '../crons/shadowfaxTracking'

const env = {
  SHADOWFAX_WEBHOOK_USERNAME: 'test-production', SHADOWFAX_WEBHOOK_PASSWORD: 'test-password',
  SHADOWFAX_STAGING_WEBHOOK_USERNAME: 'test-staging', SHADOWFAX_STAGING_WEBHOOK_PASSWORD: 'test-stage-password',
}
const basic = (username: string, password: string) => `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
const productionAuth = basic(env.SHADOWFAX_WEBHOOK_USERNAME, env.SHADOWFAX_WEBHOOK_PASSWORD)
const stagingAuth = basic(env.SHADOWFAX_STAGING_WEBHOOK_USERNAME, env.SHADOWFAX_STAGING_WEBHOOK_PASSWORD)
let checks = 0
const check = async (name: string, run: () => any) => { await run(); checks++; console.log(`PASS ${name}`) }

async function main() {
  await check('environment-specific Basic authentication, malformed and wrong credentials', () => {
    assert.equal(shadowfaxWebhookBasicCredentials('production', {}).configured, false)
    assert.equal(shadowfaxWebhookBasicCredentials('production', { ...env, SHADOWFAX_WEBHOOK_USERNAME: 'bad:name' }).configured, false)
    for (const value of ['', 'Bearer anything', 'Basic %%%', basic('test-production', 'wrong'), stagingAuth, 'Basic ' + 'a'.repeat(3000)]) {
      assert.equal(authenticateShadowfaxWebhook('production', value, '', '', env).valid, false)
    }
    assert.equal(authenticateShadowfaxWebhook('production', productionAuth, '', '', env).valid, true)
    assert.equal(authenticateShadowfaxWebhook('staging', stagingAuth, '', '', env).valid, true)
    assert.equal(authenticateShadowfaxWebhook('staging', productionAuth, '', '', env).valid, false)
  })
  await check('legacy production secret remains compatible but never authorizes staging', () => {
    assert.equal(authenticateShadowfaxWebhook('production', '', 'legacy', 'legacy', {}).valid, true)
    assert.equal(authenticateShadowfaxWebhook('production', 'Basic wrong', 'legacy', 'legacy', {}).valid, false)
    assert.equal(authenticateShadowfaxWebhook('staging', '', 'legacy', 'legacy', {}).configured, false)
  })
  await check('all portal shipment categories, invoice and custom events use the same contract', () => {
    for (const type of ['FWD Marketplace', 'FWD Warehouse', 'Return Seller', 'Return Origin', 'Seller Delivery', 'FWD', 'REV']) {
      const [event] = normalizeShadowfaxWebhooks({ awb_number: 'SFTEST123', event: 'unknown_future_event', type }, 'production')
      assert.equal(event.category, 'tracking'); assert.equal(event.payload.event, 'unknown_future_event')
    }
    assert.equal(normalizeShadowfaxWebhooks({ type: 'Invoice', invoice_number: 'TEST-INVOICE' }, 'production')[0].category, 'invoice')
    assert.equal(normalizeShadowfaxWebhooks({ invoice_details: { number: 'TEST-INVOICE' } }, 'production')[0].category, 'invoice')
    assert.equal(normalizeShadowfaxWebhooks({ awb_number: 'SFTEST123', event: 'picked', invoice_no: 'TEST-INVOICE' }, 'production')[0].category, 'tracking')
    assert.equal(normalizeShadowfaxWebhooks({ custom_account_event: true }, 'production')[0].category, 'unclassified')
  })
  await check('stable duplicate keys, staging isolation, default and custom status fields, secret redaction', () => {
    const event = { awb_number: 'SFTEST123', event: 'picked', status: 'Picked', event_timestamp: '2026-12-11T10:00:00+05:30' }
    const [a] = normalizeShadowfaxWebhooks(event, 'production')
    const [b] = normalizeShadowfaxWebhooks(Object.fromEntries(Object.entries(event).reverse()), 'production')
    assert.equal(a.event_key, b.event_key)
    assert.notEqual(a.event_key, normalizeShadowfaxWebhooks(event, 'staging')[0].event_key)
    const [c] = normalizeShadowfaxWebhooks({ ...event, status_id: 'picked', recipient_info: { name: 'Test Recipient' }, password: 'NEVER-STORE', data: { api_key: 'NEVER-STORE', pickup_otp: 'NEVER-STORE' } }, 'production')
    assert.equal(c.payload.status_id, 'picked'); assert.equal(c.payload.recipient_info.name, 'Test Recipient')
    assert.equal(JSON.stringify(c).includes('NEVER-STORE'), false)
  })
  await check('invalid events and AWBs fail before storage; bounded batches', () => {
    for (const value of [null, '', {}, [], [null], { awb_number: '../escape' }, { awb_number: {} }, Array(101).fill({ type: 'FWD' })]) {
      assert.throws(() => normalizeShadowfaxWebhooks(value, 'production'))
    }
    assert.equal(normalizeShadowfaxWebhooks([{ awb_number: 12345 }, { type: 'Invoice', invoice_number: 'TEST' }], 'production').length, 2)
  })
  await check('one parameterized durable inbox write; no order or financial mutations', async () => {
    let calls = 0
    const store = { query: async (sql: string, args: any[]) => {
      calls++; assert.ok(sql.startsWith('INSERT INTO choicemee_shadowfax_webhook_inbox'))
      assert.ok(sql.includes("integration_type='shadowfax'")); assert.ok(sql.includes("$2='production'"))
      assert.ok(sql.includes('cardinality(m.ids)=1')); assert.ok(sql.includes('ON CONFLICT (event_key) DO NOTHING'))
      assert.equal(sql.includes('SFTEST123'), false); assert.equal(args[1], 'staging')
      return { rows: [{ disposition: 'staged' }] }
    } }
    const result = await storeShadowfaxWebhooks(store, 'staging', normalizeShadowfaxWebhooks({ awb_number: 'SFTEST123' }, 'staging'))
    assert.deepEqual(result, { inserted: 1, pending: false }); assert.equal(calls, 1)
  })
  await check('tracking reconciliation uses existing outgoing-event pipeline, deduplicates orders and isolates failures', async () => {
    const synced: string[] = []; const marked: string[] = []; const claims: string[] = []
    const query = async (sql: string, args?: any[]) => {
      if (sql.includes('WITH candidates')) { assert.ok(sql.includes("environment='production'")); return { rows: [] } }
      if (sql.includes('SELECT order_id FROM (')) return { rows: [{ order_id: 'ok' }, { order_id: 'failed' }] }
      if (sql.includes('SELECT o.id')) { assert.ok(sql.includes('last_attempt_at ASC NULLS FIRST')); return { rows: [{ id: 'ok' }, { id: 'claimed-elsewhere' }] } }
      if (sql.includes('INSERT INTO choicemee_shadowfax_tracking_polls')) { claims.push(args![0]); return { rows: args![0] === 'claimed-elsewhere' ? [] : [{ order_id: args![0] }] } }
      if (sql.includes('UPDATE choicemee_shadowfax_')) { marked.push(args![0]); return { rows: [] } }
      throw new Error('Unexpected query')
    }
    const poll = createShadowfaxTrackingPoller({ enabled: () => true, query, sync: async (id, options) => {
      assert.deepEqual(options, { provider: 'shadowfax', emitEvents: true }); synced.push(id)
      if (id === 'failed') throw new Error('Carrier unavailable')
    } })
    await poll()
    assert.deepEqual(synced, ['ok', 'failed']); assert.deepEqual(marked, ['ok', 'ok'])
    assert.deepEqual(claims, ['ok', 'failed', 'claimed-elsewhere'])
    await createShadowfaxTrackingPoller({ enabled: () => false, query: async () => { throw new Error('Must not query while disabled') }, sync: async () => {} })()
  })

  const app = express(); app.use(express.json())
  let saved = 0; let reconciliations = 0; let fail = false; let duplicate = false; let acknowledgedBeforeReconcile = false
  const dependencies = {
    env, legacySecret: async () => 'legacy-test',
    store: async (environment: 'production' | 'staging', events: any[]) => {
      if (fail) throw new Error('private database error')
      saved += events.length
      return { inserted: duplicate ? 0 : events.length, pending: !duplicate && environment === 'production' && events.some(e => e.category === 'tracking') }
    },
    reconcile: async () => { reconciliations++; assert.equal(acknowledgedBeforeReconcile, true) },
  }
  app.use((_req, res, next) => { res.on('finish', () => { acknowledgedBeforeReconcile = true }); next() })
  app.post('/production', createShadowfaxWebhookHandler('production', dependencies))
  app.post('/staging', createShadowfaxWebhookHandler('staging', dependencies))
  app.post('/unconfigured', createShadowfaxWebhookHandler('staging', { ...dependencies, env: {} }))
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const send = async (path: string, auth: string, body: any) => fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body),
  })
  try {
    await check('HTTP unauthorized/unconfigured callbacks cannot write', async () => {
      assert.equal((await send('/production', '', { awb_number: 'SFTEST123' })).status, 401)
      assert.equal((await send('/production', stagingAuth, { awb_number: 'SFTEST123' })).status, 401)
      assert.equal((await send('/unconfigured', stagingAuth, { awb_number: 'SFTEST123' })).status, 503)
      assert.equal(saved, 0)
    })
    await check('HTTP staged tracking and invoice events acknowledge without live reconciliation', async () => {
      assert.equal((await send('/staging', stagingAuth, { awb_number: 'SFTEST123', event: 'delivered' })).status, 200)
      assert.equal((await send('/production', productionAuth, { type: 'Invoice', invoice_number: 'TEST-INV' })).status, 200)
      assert.equal(reconciliations, 0)
    })
    await check('HTTP production queues after durable acknowledgment and ignores duplicate work', async () => {
      const result = await send('/production', productionAuth, { awb_number: 'SFTEST123', event: 'picked' })
      assert.equal(result.status, 200); assert.equal((await result.json() as any).success, true)
      await new Promise(resolve => setImmediate(resolve)); assert.equal(reconciliations, 1)
      duplicate = true
      const again = await send('/production', productionAuth, { awb_number: 'SFTEST123', event: 'picked' })
      assert.equal((await again.json() as any).duplicate, true)
      await new Promise(resolve => setImmediate(resolve)); assert.equal(reconciliations, 1)
    })
    await check('HTTP malformed events fail 400; failed durable writes fail 503 without leaking errors', async () => {
      assert.equal((await send('/production', productionAuth, {})).status, 400)
      fail = true
      const result = await send('/production', productionAuth, { awb_number: 'SFTEST123' })
      assert.equal(result.status, 503); assert.equal((await result.text()).includes('private database error'), false)
    })
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
  console.log(`Shadowfax webhooks: ${checks} safety/HTTP groups passed. No carrier requests or production writes.`)
}

main().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => {
  void pool.end(); void shadowfaxBookingLockPool.end()
})
