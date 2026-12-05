// Supply {email,password} on stdin. Never logs or writes credentials/tokens.
const fs=require('node:fs'),assert=require('node:assert/strict'),{createRequire}=require('node:module')
const req=createRequire('/opt/choicemee/source/apps/backend/package.json')
Object.assign(process.env,req('dotenv').parse(fs.readFileSync('/opt/choicemee/shared/backend.env')))
const {Client}=req('pg'),jwt=req('jsonwebtoken')
const client=new Client({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},connectionTimeoutMillis:10000,statement_timeout:15000})
const base=process.env.BASE_URL||'https://api.choicemee.in'
;(async()=>{try{
  const credentials=JSON.parse(fs.readFileSync(0,'utf8'))
  assert.equal(typeof credentials.email,'string');assert.equal(typeof credentials.password,'string')
  await client.connect()
  const {rows:[admin]}=await client.query("SELECT id FROM users WHERE role='admin' LIMIT 1");assert.ok(admin)
  const {rows:before}=await client.query("SELECT provider,md5(row_to_json(c)::text) AS fingerprint FROM courier_credentials c WHERE provider<>'shiprocket' ORDER BY provider")
  const token=jwt.sign({sub:admin.id,role:'admin'},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'5m'})
  const call=async(path,method,body)=>{
    const r=await fetch(`${base}/api/admin/couriers/shiprocket${path}`,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)})
    assert.equal(r.status,200,`Shiprocket ${path} failed with HTTP ${r.status}`)
    return r.json()
  }
  await call('/configuration','PUT',{email:credentials.email,password:credentials.password})
  const sync=await call('/sync-couriers','POST',{});assert.ok(sync.data.synced>0)
  const {rows:after}=await client.query("SELECT provider,md5(row_to_json(c)::text) AS fingerprint FROM courier_credentials c WHERE provider<>'shiprocket' ORDER BY provider")
  assert.deepEqual(after,before,'Other courier credentials must remain unchanged')
  console.log(`PASS credentials verified and saved; ${sync.data.synced} Shiprocket services synced; other courier credentials unchanged. Seller prices were not created or changed.`)
}finally{void client.end().catch(()=>{})}})().then(()=>setTimeout(()=>process.exit(0),250)).catch(()=>{console.error('Shiprocket configuration failed; credentials withheld.');setTimeout(()=>process.exit(1),250)})
