// Offline branding contracts. No live orders, labels, manifests or carrier calls.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const root = path.resolve(__dirname, '../..'), backend = process.env.CHOICEMEE_STAGED_BACKEND || path.join(root, 'apps/backend')
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test'
const ts = require(path.join(backend, 'node_modules/typescript'))
const cache = new Map()
function sourceModule(file) {
  if (cache.has(file)) return cache.get(file)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }; cache.set(file, module.exports)
  const localRequire = name => {
    if (name === './constants') return { courierLogos: { 'Delhivery Surface': 'delhivery-logo', 'Delhivery Express': 'delhivery-logo' }, defaultLogo: 'fallback', deliveryOneLogo: 'delhivery-logo' }
    if (name.startsWith('.')) { const base = path.resolve(path.dirname(file), name); return sourceModule(['.ts', '.js'].map(ext => base + ext).find(fs.existsSync)) }
    return require(name)
  }
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename: file })(localRequire, module, module.exports)
  cache.set(file, module.exports); return module.exports
}
;(async () => {
  const server = require(path.join(backend, 'dist/utils/carrierBranding'))
  const client = sourceModule(path.join(root, 'apps/client/src/utils/courierDisplay.ts'))
  const admin = sourceModule(path.join(root, 'apps/admin/src/utils/courierDisplay.js'))
  const fixtures = [
    [{ id: 15143, name: 'Any catalog wording', serviceProvider: 'shiprocket' }, 'INDIAPOST BUSINESS'],
    [{ courier_id: 15143, courier_partner: 'India Post-Business Parcel Prepaid_2.0', integration_type: 'shiprocket' }, 'INDIAPOST BUSINESS'],
    ['India Post-Business Parcel Prepaid_2.0 (Shiprocket) (Shiprocket)', 'INDIAPOST BUSINESS'],
    ['INDIAPOST BUSINESS', 'INDIAPOST BUSINESS'],
    [{ id: 225, name: 'India Post-Business Parcel Surface Prepaid', serviceProvider: 'shiprocket' }, 'India Post-Business Parcel Surface Prepaid'],
    [{ id: 400, name: 'India Post - Speed Post Prepaid', serviceProvider: 'shiprocket' }, 'India Post - Speed Post Prepaid'],
    [{ id: 15143, name: 'Unrelated Courier', serviceProvider: 'another-provider' }, 'Unrelated Courier'],
    [{ id: 43, name: 'Delhivery Surface (Shiprocket)', serviceProvider: 'shiprocket' }, 'Delhivery Surface'],
  ]
  for (const [input, expected] of fixtures) {
    const before = JSON.stringify(input)
    assert.equal(server.publicCourierName(input), expected)
    assert.equal(client.getCourierDisplayName(input), expected)
    assert.equal(admin.getCourierDisplayName(input), expected)
    assert.equal(JSON.stringify(input), before, 'presentation must not mutate booking IDs/names')
  }
  assert.equal(client.getCourierLogo(fixtures[0][0]), '/logo/integrations/india-post.png')
  assert.equal(client.getCourierLogo(fixtures[4][0]), '/logo/integrations/india-post.png')
  assert.equal(client.getCourierDisplayName({ id: 99, serviceProvider: 'deliveryone', name: 'Delhivery Surface' }), 'Delhivery Surface')
  assert.equal(client.getCourierDisplayName({ id: 100, serviceProvider: 'deliveryone', name: 'Delhivery Express' }), 'Delhivery Express')
  assert.equal(admin.getProviderDisplayName('shiprocket'), 'Carrier Network')
  const { ShiprocketError } = require(path.join(backend, 'dist/models/services/couriers/shiprocketApi.service'))
  const failure = new ShiprocketError('Shiprocket API request failed', 422, true)
  assert.equal(failure.statusCode, 422); assert.equal(failure.ambiguous, true); assert.ok(!/shiprocket/i.test(failure.message))
  const output = path.join(root, 'tmp/pdfs/carrier-branding'); fs.mkdirSync(output, { recursive: true })
  const order = { integration_type: 'shiprocket', courier_id: 15143, courier_partner: 'India Post-Business Parcel Prepaid_2.0 (Shiprocket)', order_number: 'BRAND-TEST-ONLY', awb_number: 'TEST000000001', weight: 3000, length: 30, breadth: 20, height: 20, order_type: 'prepaid', shipping_mode: 'surface', buyer_name: 'Test Recipient', pincode: '247554', pickup_details: { warehouse_name: 'Test Warehouse' } }
  const { buildShipmentLabelPdfBuffer } = require(path.join(backend, 'dist/models/services/choicemeLabel.service'))
  const { buildCarrierManifestPdfBuffer } = require(path.join(backend, 'dist/models/services/carrierManifest.service'))
  const label = await buildShipmentLabelPdfBuffer({ order, sellerName: 'Test Seller', sellerAddressLines: ['Test Street 12', 'Delhi 110001'], sellerContact: '9999999999', customerName: 'Test Recipient', customerPhone: '9999999998', customerAddressLines: ['Test Street 14', 'Delhi 110002'], orderDate: '11 Dec 2026', invoiceNo: 'TEST-001', paymentMethod: 'PREPAID', paymentColor: '#111111', normalizedItems: [{ productId: 'TEST', productName: 'Test Item', unitPrice: 2000, quantity: 1, lineTotal: 2000 }], footerUrl: '', preferences: { noteEnabled: true, labelNote: 'Test note: please handle carefully.' } })
  const manifest = await buildCarrierManifestPdfBuffer([order])
  const many = await buildCarrierManifestPdfBuffer(Array.from({ length: 65 }, (_, n) => ({ ...order, awb_number: `TEST${String(n).padStart(9, '0')}` })))
  const pdfjs = await import(require('node:url').pathToFileURL(path.join(backend, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
  for (const [name, buffer] of [['label', label], ['manifest', manifest], ['manifest-many', many]]) {
    fs.writeFileSync(path.join(output, `${name}.pdf`), buffer)
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise
    let text = ''; for (let n = 1; n <= pdf.numPages; n++) text += (await (await pdf.getPage(n)).getTextContent()).items.map(i => i.str).join(' ')
    text = text.replace(/\s+/g, ' ')
    assert.match(text, /INDIAPOST BUSINESS/); assert.ok(!/shiprocket|DELIVERYONE/i.test(text), 'no internal provider brand in documents')
    if (name === 'label') { assert.equal(pdf.numPages, 1); assert.match(text, /TEST000000001/); assert.match(text, /Test note/) }
    if (name === 'manifest-many') {
      assert.ok(pdf.numPages > 1)
      const last = (await (await pdf.getPage(pdf.numPages)).getTextContent()).items.map(i => i.str).join(' ')
      assert.match(last, /TEST000000064/, 'signatures must stay with actual shipment rows')
    }
    console.log('PASS PDF', name, 'pages', pdf.numPages); await pdf.destroy()
  }
  await assert.rejects(buildCarrierManifestPdfBuffer([{ ...order, awb_number: '' }]))
  const clientDb = require(path.join(backend, 'dist/models/client'))
  const integration = require(path.join(backend, 'dist/models/services/shiprocketIntegration.service'))
  const upload = require(path.join(backend, 'dist/models/services/upload.service'))
  const service = require(path.join(backend, 'dist/models/services/shiprocket.service'))
  const saved = { db: clientDb.db, carrier: integration.getShiprocketService, upload: upload.uploadBufferToR2, sign: upload.presignDownload }
  const confirmed = { ...order, id: 'test-order-id', user_id: 'test-owner', shipment_id: '12345' }
  const events = [], updates = []
  const tx = {
    select: () => ({ from: () => ({ where: async () => [confirmed] }) }),
    update: () => ({ set: payload => ({ where: async () => { updates.push(payload) } }) }),
  }
  try {
    clientDb.db = { transaction: async run => run(tx) }
    integration.getShiprocketService = async () => ({ invoke: async (id, input) => {
      assert.equal(id, 'labels-manifests-invoice-generate-manifest', 'never call booking, AWB or pickup APIs')
      assert.deepEqual(input.body.shipment_id, [12345]); events.push('carrier-confirmed')
      return { status: 1, manifest_url: 'https://carrier.example.test/original.pdf' }
    } })
    upload.uploadBufferToR2 = async args => { assert.equal(args.userId, 'test-owner'); assert.equal(args.folderKey, 'manifests'); events.push('handover-copy'); return { key: 'manifests/test-owner/branded.pdf' } }
    upload.presignDownload = async key => { assert.equal(key, 'manifests/test-owner/branded.pdf'); return 'https://storage.example.test/branded.pdf' }
    const result = await service.generateManifestService({ type: 'b2c', awbs: [order.awb_number], userId: 'test-owner' })
    assert.deepEqual(events, ['carrier-confirmed', 'handover-copy'])
    assert.equal(result.manifest_key, 'manifests/test-owner/branded.pdf'); assert.equal(result.manifest_url, 'https://storage.example.test/branded.pdf')
    assert.equal(updates.length, 1); assert.equal(updates[0].manifest, result.manifest_key)
    assert.ok(!Object.hasOwn(updates[0], 'awb_number') && !Object.hasOwn(updates[0], 'order_status'))
    console.log('PASS carrier confirmation precedes neutral manifest upload; no AWB/status/booking changes (mocked)')
  } finally { clientDb.db = saved.db; integration.getShiprocketService = saved.carrier; upload.uploadBufferToR2 = saved.upload; upload.presignDownload = saved.sign }
  console.log('PASS client/admin/server names, provider collisions, unchanged IDs, India Post icon, safe errors and label/manifest fixtures; no live writes')
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1) })
