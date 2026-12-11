// Read-only audit: compare every saved seller warehouse with the live Shiprocket list.
const assert=require('node:assert/strict'),path=require('node:path')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
const load=name=>require(path.join(backend,`dist/${name}`))
const {pool}=load('models/client')
const {getShiprocketService,shiprocketBookingLockPool}=load('models/services/shiprocketIntegration.service')
const {shiprocketWarehousePool,shiprocketWarehouseStatus}=load('models/services/shiprocketWarehouse.service')
const {buildShiprocketWarehousePayload,matchedShiprocketPickupVersion,shiprocketPickupRows}=load('models/services/couriers/shiprocketWarehousePayload')
;(async()=>{
  const service=await getShiprocketService()
  const remote=shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
  const {rows}=await pool.query(`SELECT p.id AS warehouse_id,p."userId" AS seller_id,a.*,u.email AS owner_email
    FROM pickup_addresses p JOIN addresses a ON a.id=p."addressId" AND a."userId"=p."userId" JOIN users u ON u.id=p."userId"`)
  const {rows:[total]}=await pool.query('SELECT count(*)::int AS count FROM pickup_addresses')
  assert.equal(rows.length,total.count,'warehouse ownership inconsistency')
  const status=await shiprocketWarehouseStatus(),states=new Map(status.warehouses.map(row=>[row.warehouse_id,row]))
  const allowInvalid=process.argv.includes('--allow-invalid')
  const allowBlocked=process.argv.includes('--allow-blocked')
  let invalid=0,blocked=0
  const names=new Set(),ids=new Set()
  for(const row of rows){
    const state=states.get(row.warehouse_id)
    let payload
    try{payload=buildShiprocketWarehousePayload(row.seller_id,row.warehouse_id,row,row.owner_email)}
    catch(error){if((allowInvalid||allowBlocked)&&state?.state==='invalid'){assert.ok(state.last_error);invalid++;continue}throw error}
    const expected={...payload,pickup_location:state?.pickup_location||payload.pickup_location}
    const matches=remote.filter(location=>location.pickup_location===expected.pickup_location)
    if((allowInvalid||allowBlocked)&&state?.state==='invalid'&&matches.length===0){assert.ok(state.last_error,'invalid version needs an actionable error');invalid++;continue}
    if(allowBlocked&&['uncertain','failed','invalid'].includes(state?.state)){assert.ok(state.last_error,'blocked version needs an actionable error');blocked++;continue}
    assert.equal(matches.length,1,`expected one remote location for warehouse ${row.warehouse_id}`)
    assert.ok(matchedShiprocketPickupVersion(expected,matches[0]),`remote fields differ for warehouse ${row.warehouse_id}`)
    assert.ok(!names.has(expected.pickup_location),'duplicate carrier pickup reference');names.add(expected.pickup_location)
    assert.ok(!ids.has(String(matches[0].id)),'remote ID shared between seller warehouses');ids.add(String(matches[0].id))
    assert.equal(state?.state,'confirmed')
  }
  assert.equal(status.total,rows.length);assert.equal((status.counts.confirmed||0)+invalid+blocked,rows.length)
  console.log('PASS',JSON.stringify({warehouses:rows.length,sellers:new Set(rows.map(row=>row.seller_id)).size,confirmed:status.counts.confirmed,invalid,blocked,complete:invalid+blocked===0,remoteTotal:remote.length,uniquePickupNames:names.size,uniquePickupIds:ids.size}))
  console.log('PASS every accepted warehouse matches live carrier data; rejected versions remain flagged; no orders or AWBs created')
})().then(()=>finish(0)).catch(error=>{console.error('FAIL',error instanceof assert.AssertionError?error.message:'Warehouse audit unavailable.');finish(1)})
function finish(code){void pool.end();void shiprocketBookingLockPool.end();void shiprocketWarehousePool.end();setTimeout(()=>process.exit(code),250)}
