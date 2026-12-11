// Explicit single-order document repair only. Never books/cancels, changes an AWB or touches wallets.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const backend = process.env.CHOICEMEE_STAGED_BACKEND || path.resolve(__dirname, '../../apps/backend')
const load = name => require(path.join(backend, `dist/${name}`))
const { pool, db } = load('models/client')
const { generateLabelForOrder } = load('models/services/choicemeLabel.service')
const { presignDownload } = load('models/services/upload.service')
;(async () => {
  const id = process.argv.find(arg => arg.startsWith('--order-id='))?.slice('--order-id='.length)
  assert.match(id || '', /^[a-f0-9-]{36}$/i, 'An explicit order UUID is required')
  const { rows: [order] } = await pool.query(`SELECT o.*,md5(row_to_json(o)::text) AS _fingerprint FROM b2c_orders o
    WHERE id=$1 AND integration_type='shadowfax' AND NULLIF(trim(awb_number),'') IS NOT NULL`, [id])
  assert.ok(order, 'An existing booked Shadowfax order is required')
  console.log(JSON.stringify({ order: order.order_number, awb: order.awb_number, apply: process.argv.includes('--apply') }))
  if (!process.argv.includes('--apply')) return
  const backup = process.env.CHOICEMEE_LABEL_BACKUP
  assert.ok(backup && path.isAbsolute(backup), 'A protected backup file path is required')
  fs.mkdirSync(path.dirname(backup), { recursive: true, mode: 0o700 })
  fs.writeFileSync(backup, JSON.stringify({ createdAt: new Date().toISOString(), order }, null, 2), { mode: 0o600, flag: 'wx' })
  const key = await generateLabelForOrder(order, order.user_id, db)
  const signed = await presignDownload(key), url = Array.isArray(signed) ? signed[0] : signed
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  assert.equal(response.status, 200, 'New label must download before its key is published')
  const buffer = Buffer.from(await response.arrayBuffer()); assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
  const pdfjs = await import(require('node:url').pathToFileURL(path.join(backend, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise
  assert.equal(pdf.numPages, 1)
  const text = (await (await pdf.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
  assert.match(text, /Courier:\s*Shadowfax/); assert.ok(!/DELIVERYONE|DELHIVERY/i.test(text))
  assert.ok(text.replace(/\s/g, '').includes(order.awb_number)); assert.ok(text.replace(/\s/g, '').includes(order.order_number))
  await pdf.destroy()
  const changed = await pool.query(`UPDATE b2c_orders o SET label=$1 WHERE id=$2 AND user_id=$3
    AND integration_type='shadowfax' AND label IS NOT DISTINCT FROM $4 AND md5(row_to_json(o)::text)=$5`,
    [key, order.id, order.user_id, order.label, order._fingerprint])
  assert.equal(changed.rowCount, 1, 'Order changed while rendering. Refusing to overwrite newer data')
  const { rows: [after] } = await pool.query('SELECT * FROM b2c_orders WHERE id=$1', [order.id])
  const before = { ...order }, current = { ...after }; delete before.label; delete before._fingerprint; delete current.label
  assert.deepEqual(current, before, 'All non-label order data must stay identical')
  console.log(JSON.stringify({ repaired: true, order: order.order_number, awb: order.awb_number, onlyLabelChanged: true, oldDocumentRetained: true, downloadStatus: response.status }))
})().then(() => { void pool.end(); setTimeout(() => process.exit(0), 250) }).catch(error => {
  console.error(error.message); void pool.end(); setTimeout(() => process.exit(1), 250)
})
