// Verify readable references, seller collisions and legacy replay safety in ONE rolled-back transaction.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const { createHash, randomUUID } = require('node:crypto'), { createRequire } = require('node:module')
const backend = process.env.CHOICEMEE_STAGED_BACKEND || '/opt/choicemee/source/apps/backend'
const req = createRequire(path.join(backend, 'package.json'))
Object.assign(process.env, req('dotenv').parse(fs.readFileSync('/opt/choicemee/shared/backend.env')))
const { Client } = req('pg')
const { resolveShadowfaxOrderReference } = req(path.join(backend, 'dist/models/services/couriers/shadowfaxOrderReference'))
const { legacyShadowfaxOrderId } = req(path.join(backend, 'dist/models/services/couriers/shadowfaxPayload'))
const client = new Client({ connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 10000, statement_timeout: 15000 })
;(async () => {
  try {
    await client.connect(); await client.query('BEGIN')
    const base = 'https://dale.shadowfax.in/api', account = createHash('sha256').update(base).digest('hex')
    const sellerA = randomUUID(), sellerB = randomUUID(), order = 'QA-' + randomUUID()
    assert.equal(await resolveShadowfaxOrderReference(client, base, sellerA, order), order)
    assert.equal(await resolveShadowfaxOrderReference(client, base, sellerA, order), order)
    const second = await resolveShadowfaxOrderReference(client, base, sellerB, order)
    assert.ok(second.startsWith(order + '-CM-')); assert.notEqual(second, order)
    assert.equal(await resolveShadowfaxOrderReference(client, base, sellerB, order), second)
    assert.equal(await resolveShadowfaxOrderReference(client, 'https://dale.staging.shadowfax.in/api', sellerB, order), order)
    for (const state of ['confirmed', 'pending', 'uncertain']) {
      const original = order + '-' + state, legacy = legacyShadowfaxOrderId(sellerA, original)
      await client.query(`INSERT INTO choicemee_shadowfax_bookings(account_key,client_order_id,seller_id,direction,payload_hash,state)
        VALUES($1,$2,$3,'forward','QA-ONLY',$4)`, [account, legacy, sellerA, state])
      assert.equal(await resolveShadowfaxOrderReference(client, base, sellerA, original), legacy, 'Legacy booking identity must never change')
    }
    const reservedLegacy = legacyShadowfaxOrderId(sellerA, order)
    // A manually entered order number equal to another seller's legacy key must be qualified, not adopted.
    await client.query(`INSERT INTO choicemee_shadowfax_bookings(account_key,client_order_id,seller_id,direction,payload_hash,state)
      VALUES($1,$2,$3,'forward','QA-ONLY','confirmed')`, [account, reservedLegacy, sellerA])
    assert.notEqual(await resolveShadowfaxOrderReference(client, base, sellerB, reservedLegacy), reservedLegacy)
    await client.query('ROLLBACK')
    const { rows: [remaining] } = await client.query('SELECT count(*)::int AS count FROM choicemee_shadowfax_order_references WHERE seller_id=ANY($1::uuid[])', [[sellerA, sellerB]])
    assert.equal(remaining.count, 0)
    console.log('PASS readable exact order IDs, cross-seller collisions, environment isolation, confirmed/pending/uncertain legacy identity preservation and rollback. No carrier requests.')
  } finally { await client.query('ROLLBACK').catch(() => {}); void client.end().catch(() => {}) }
})().then(() => setTimeout(() => process.exit(0), 250)).catch(error => { console.error(error.message); setTimeout(() => process.exit(1), 250) })
