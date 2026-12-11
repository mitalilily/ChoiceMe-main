// Refresh document links only. Old PDFs are retained; never creates carrier shipments.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
const load=name=>require(path.join(backend,`dist/${name}`))
const {pool}=load('models/client'),{db}=load('models/client')
const {generateLabelForOrder}=load('models/services/choicemeLabel.service')
const {presignDownload}=load('models/services/upload.service')
;(async()=>{
  const {rows}=await pool.query("SELECT o.*,md5(row_to_json(o)::text) AS _fingerprint FROM b2c_orders o WHERE integration_type='shiprocket' AND NULLIF(trim(awb_number),'') IS NOT NULL ORDER BY id")
  console.log('LABEL_REFRESH_SCOPE',rows.length)
  if(!process.argv.includes('--apply'))return
  const backup=process.env.CHOICEMEE_LABEL_BACKUP
  assert.ok(backup&&path.isAbsolute(backup),'An explicit protected backup path is required')
  fs.mkdirSync(path.dirname(backup),{recursive:true,mode:0o700})
  fs.writeFileSync(backup,JSON.stringify({createdAt:new Date().toISOString(),orders:rows},null,2),{mode:0o600,flag:'wx'})
  const pdfjs=await import(require('node:url').pathToFileURL(path.join(backend,'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
  for(const order of rows){
    const key=await generateLabelForOrder(order,order.user_id,db)
    const signed=await presignDownload(key),url=Array.isArray(signed)?signed[0]:signed
    const response=await fetch(url,{signal:AbortSignal.timeout(30000)});assert.ok(response.ok,'new label read-back failed')
    const pdf=await pdfjs.getDocument({data:new Uint8Array(await response.arrayBuffer()),isEvalSupported:false}).promise
    assert.equal(pdf.numPages,1,'label must stay on one page')
    const text=(await(await pdf.getPage(1)).getTextContent()).items.map(i=>i.str).join(' ').replace(/\s+/g,' ')
    assert.ok(!/shiprocket|DELIVERYONE/i.test(text),'internal branding must not appear')
    if(Number(order.courier_id)===15143)assert.match(text,/INDIAPOST BUSINESS/)
    assert.ok(text.replace(/\s/g,'').includes(String(order.awb_number).replace(/\s/g,'')),'AWB must remain unchanged')
    await pdf.destroy()
    const {rowCount}=await pool.query('UPDATE b2c_orders o SET label=$1 WHERE id=$2 AND user_id=$3 AND integration_type=$4 AND label IS NOT DISTINCT FROM $5 AND md5(row_to_json(o)::text)=$6',[key,order.id,order.user_id,'shiprocket',order.label,order._fingerprint])
    assert.equal(rowCount,1,'order changed during refresh; refusing to overwrite a newer document')
    const {rows:[after]}=await pool.query('SELECT * FROM b2c_orders WHERE id=$1',[order.id])
    const before={...order},current={...after};delete before.label;delete before._fingerprint;delete current.label;assert.deepEqual(current,before,'non-label order fields must stay unchanged')
    console.log('LABEL_REFRESHED',JSON.stringify({id:order.id,oldDocumentRetained:true,onlyLabelChanged:true}))
  }
})().then(()=>{void pool.end();setTimeout(()=>process.exit(0),250)}).catch(error=>{console.error('LABEL_REFRESH_FAILED',error.message);void pool.end();setTimeout(()=>process.exit(1),250)})
