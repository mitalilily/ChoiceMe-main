// Offline PDF regression fixtures, never uploads or books a shipment.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const backend = process.env.CHOICEMEE_STAGED_BACKEND || path.resolve(__dirname, '../../apps/backend')
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test'
const { buildShipmentLabelPdfBuffer } = require(path.join(backend, 'dist/models/services/choicemeLabel.service'))
;(async () => {
  const pdfjs = await import(require('node:url').pathToFileURL(path.join(backend, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
  const output = path.resolve(process.env.CHOICEMEE_PDF_FIXTURES || path.join(__dirname, '../../tmp/pdfs/shadowfax-labels'))
  fs.mkdirSync(output, { recursive: true })
  for (const [provider, expected] of [['shadowfax', 'Shadowfax'], ['deliveryone', 'DELIVERYONE'], ['delhivery', 'DELHIVERY']]) {
    const order = { integration_type: provider, courier_partner: provider, courier_id: provider === 'shadowfax' ? 101 : 99,
      shipment_id: 'TEST-SHIPMENT', deliveryone_label_meta: { sort_code: 'LEGACY-TEST' },
      order_number: 'ORD-TEST-123', awb_number: 'SFTEST123', order_type: 'prepaid', shipping_mode: 'surface',
      order_amount: 500, weight: 0.5, length: 10, breadth: 10, height: 10 }
    const buffer = await buildShipmentLabelPdfBuffer({ order, sellerName: 'Test Seller', sellerAddressLines: ['Test warehouse street', 'Delhi 110004'],
      sellerContact: '9999999999', customerName: 'Test Buyer', customerPhone: '9999999998', customerAddressLines: ['Test customer street', 'Delhi 110011'],
      orderDate: '11 Dec 2026', invoiceNo: 'TEST-INV', paymentMethod: 'PREPAID', paymentColor: '#111111',
      normalizedItems: [{ productId: 'TEST', productName: 'Test Item', unitPrice: 500, quantity: 1, lineTotal: 500 }], preferences: {}, footerUrl: '' })
    const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise
    assert.equal(document.numPages, 1)
    const text = (await (await document.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
    assert.match(text, new RegExp('Courier:\\s*' + expected)); assert.ok(text.replace(/\s/g, '').includes('ORD-TEST-123')); assert.match(text, /SFTEST123/)
    if (provider === 'shadowfax') assert.ok(!/DELIVERYONE|DELHIVERY/i.test(text))
    await document.destroy(); fs.writeFileSync(path.join(output, `${provider}.pdf`), buffer)
  }
  console.log('PASS Shadowfax label branding, explicit provider over legacy metadata, readable order/AWB and existing provider regressions')
})().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => {
  void require(path.join(backend, 'dist/models/client')).pool.end()
})
