import PdfPrinter from 'pdfmake'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isIndiaPostCourier, publicCourierName } from '../../utils/carrierBranding'

/** ChoiceMee handover copy. Carrier confirmation still happens upstream. */
export async function buildCarrierManifestPdfBuffer(orders: any[]) {
  if (!orders.length || orders.some(order => !String(order.awb_number || '').trim())) throw new Error('Confirmed shipment AWBs are required for a handover manifest.')
  const first = orders[0]
  const pickup = typeof first.pickup_details === 'string' ? JSON.parse(first.pickup_details) : first.pickup_details || {}
  const indiaPost = orders.every(order => isIndiaPostCourier(order) || publicCourierName(order) === 'INDIAPOST BUSINESS')
  const logo = indiaPost ? `data:image/png;base64,${readFileSync(path.join(__dirname, '../../assets/india-post.png')).toString('base64')}` : null
  const rows = orders.map((order, index) => [String(index + 1), `${order.awb_number}\n${order.order_number || ''}`, publicCourierName(order), `${order.buyer_name || '-'}\n${order.pincode || '-'}`, `${Number(order.weight || 0) / 1000} kg`])
  const table = (body: any[]) => ({ table: { headerRows: 1, dontBreakRows: true, widths: [20, 100, 104, '*', 48], body: [
    ['No.', 'AWB / Order', 'Courier', 'Consignee / Pincode', 'Weight'].map(text => ({ text, bold: true, fillColor: '#f2f3f5' })), ...body,
  ] }, layout: 'lightHorizontalLines' })
  const definition: any = {
    info: { title: 'ChoiceMee Handover Manifest', author: 'ChoiceMee', creator: 'ChoiceMee' },
    pageSize: 'A4', pageMargins: [28, 30, 28, 36], defaultStyle: { font: 'Helvetica', fontSize: 9 },
    footer: (page: number, total: number) => ({ text: `ChoiceMee Logistics | ${page} / ${total}`, alignment: 'center', fontSize: 8, margin: [0, 10, 0, 0] }),
    content: [
      { columns: [
        { stack: [{ text: 'ChoiceMee Logistics', fontSize: 16, bold: true }, { text: 'Handover Manifest', fontSize: 12, margin: [0, 4, 0, 0] }] },
        ...(logo ? [{ image: logo, fit: [46, 46], width: 46 }] : []),
      ], margin: [0, 0, 0, 14] },
      { text: `Generated: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`, margin: [0, 0, 0, 5] },
      { text: `Pickup: ${pickup.warehouse_name || pickup.name || '-'}`, margin: [0, 0, 0, 5] },
      { text: `Total shipments: ${orders.length}`, bold: true, margin: [0, 0, 0, 14] },
      ...(rows.length > 20 ? [table(rows.slice(0, -3))] : []),
      { unbreakable: true, stack: [
        table(rows.length > 20 ? rows.slice(-3) : rows),
        { text: 'Handed over by: ____________________     Received by: ____________________', margin: [0, 28, 0, 12] },
        { text: 'Pickup date / time: ____________________     Signature / stamp: ____________________' },
      ] },
    ],
  }
  const printer = new PdfPrinter({ Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' } })
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [], doc = printer.createPdfKitDocument(definition)
    doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject); doc.end()
  })
}
