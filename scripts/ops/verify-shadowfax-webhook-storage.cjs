// Real PostgreSQL inbox tests in one rolled-back transaction. No carrier calls or real orders.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const backend = process.env.CHOICEMEE_STAGED_BACKEND || '/opt/choicemee/source/apps/backend'
const req = createRequire(path.join(backend, 'package.json'))
Object.assign(process.env, req('dotenv').parse(fs.readFileSync('/opt/choicemee/shared/backend.env')))
const { Client } = req('pg')
const { normalizeShadowfaxWebhooks, storeShadowfaxWebhooks } = req(path.join(backend, 'dist/models/services/couriers/shadowfaxWebhook'))
const client = new Client({ connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000, statement_timeout: 15000 })
;(async () => {
  let rolledBack = false
  try {
    await client.connect()
    const { rows: [before] } = await client.query('SELECT count(*)::int AS count FROM choicemee_shadowfax_webhook_inbox')
    await client.query('BEGIN')
    // PostgreSQL resolves this private temp table before public.b2c_orders.
    await client.query('CREATE TEMP TABLE b2c_orders(id uuid, awb_number text, integration_type text) ON COMMIT DROP')
    const id = randomUUID(), awb = 'QA' + randomUUID().replaceAll('-', '')
    const other = 'QA' + randomUUID().replaceAll('-', ''), ambiguous = 'QA' + randomUUID().replaceAll('-', '')
    await client.query('INSERT INTO b2c_orders VALUES($1,$2,$3),($4,$5,$6),($7,$8,$3),($9,$8,$3)',
      [id, awb, 'shadowfax', randomUUID(), other, 'shiprocket', randomUUID(), ambiguous, randomUUID()])
    const body = { awb_number: awb, event: 'picked', status: 'Picked', event_timestamp: new Date().toISOString() }
    const save = (environment, payload) => storeShadowfaxWebhooks(client, environment, normalizeShadowfaxWebhooks(payload, environment))
    assert.deepEqual(await save('production', body), { inserted: 1, pending: true })
    assert.deepEqual(await save('production', Object.fromEntries(Object.entries(body).reverse())), { inserted: 0, pending: false })
    assert.deepEqual(await save('staging', body), { inserted: 1, pending: false })
    assert.deepEqual(await save('production', { type: 'Invoice', invoice_number: 'QA-INV', awb_number: awb }), { inserted: 1, pending: false })
    assert.deepEqual(await save('production', { awb_number: other, event: 'delivered' }), { inserted: 1, pending: false })
    assert.deepEqual(await save('production', { awb_number: ambiguous, event: 'delivered' }), { inserted: 1, pending: false })
    assert.deepEqual(await save('production', [{ custom_event: 'QA-' + awb }, { awb_number: awb, status_id: 'future_unknown_event' }]), { inserted: 2, pending: true })
    const { rows: staged } = await client.query("SELECT * FROM choicemee_shadowfax_webhook_inbox WHERE awb_number=$1 AND environment='staging'", [awb])
    assert.equal(staged.length, 1); assert.equal(staged[0].order_id, null); assert.equal(staged[0].disposition, 'staged')
    const { rows: invoice } = await client.query("SELECT * FROM choicemee_shadowfax_webhook_inbox WHERE awb_number=$1 AND category='invoice'", [awb])
    assert.equal(invoice[0].order_id, null); assert.equal(invoice[0].disposition, 'needs_review')
    const { rows: unmatched } = await client.query('SELECT * FROM choicemee_shadowfax_webhook_inbox WHERE awb_number=$1', [other])
    assert.equal(unmatched[0].order_id, null); assert.equal(unmatched[0].disposition, 'unmatched')
    const { rows: conflicting } = await client.query('SELECT * FROM choicemee_shadowfax_webhook_inbox WHERE awb_number=$1', [ambiguous])
    assert.equal(conflicting[0].order_id, null); assert.equal(conflicting[0].disposition, 'ambiguous')
    const { rows: tracking } = await client.query("SELECT * FROM choicemee_shadowfax_webhook_inbox WHERE awb_number=$1 AND environment='production' AND category='tracking'", [awb])
    assert.equal(tracking.length, 2); assert.ok(tracking.every(row => row.order_id === id && row.disposition === 'pending_tracking'))
    await client.query('ROLLBACK'); rolledBack = true
    const { rows: [after] } = await client.query('SELECT count(*)::int AS count FROM choicemee_shadowfax_webhook_inbox')
    assert.equal(after.count, before.count, 'QA events must not remain committed')
    console.log('PASS PostgreSQL durable inbox, duplicate suppression, default/custom statuses, batches, staging/invoice isolation, cross-carrier and ambiguous AWBs; confirmed rollback')
  } finally {
    if (!rolledBack) await client.query('ROLLBACK').catch(() => {})
    void client.end().catch(() => {})
  }
})().then(() => setTimeout(() => process.exit(0), 250)).catch(error => {
  console.error(error.message); setTimeout(() => process.exit(1), 250)
})
