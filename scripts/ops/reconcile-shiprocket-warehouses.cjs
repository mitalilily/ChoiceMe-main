// Explicit, backed-up pickup-only reconciliation. Never books/cancels a shipment.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const backend=process.env.CHOICEMEE_STAGED_BACKEND||path.resolve(__dirname,'../../apps/backend')
const load=name=>require(path.join(backend,`dist/${name}`))
const {pool}=load('models/client')
const wh=load('models/services/shiprocketWarehouse.service')
const integration=load('models/services/shiprocketIntegration.service')
const {shiprocketPickupRows}=load('models/services/couriers/shiprocketWarehousePayload')
async function fingerprints(){
  const result={}
  for(const table of ['addresses','pickup_addresses','b2c_orders','shipping_rates','shipping_rate_slabs','shipping_rate_cod_slabs','courier_credentials','couriers','choicemee_shadowfax_bookings']){
    // Orders can legitimately change during live operations. Keep their snapshot
    // for audit, but assert immutability only for configuration/address tables.
    result[table]=(await pool.query(`SELECT count(*)::int AS count,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text)),'')) AS hash FROM ${table} t`)).rows[0]
  }
  return result
}
;(async()=>{
  assert.ok(process.argv.includes('--apply'),'Pass --apply for authorized carrier pickup registration')
  const backup=process.env.CHOICEMEE_WAREHOUSE_BACKUP
  assert.ok(backup&&path.isAbsolute(backup),'A new absolute private backup path is required')
  const service=await integration.getShiprocketService()
  const remote=shiprocketPickupRows(await service.invoke('pickup-addresses-get-all-pickup-locations'))
  const before=await fingerprints()
  const rows=(await pool.query('SELECT * FROM choicemee_shiprocket_warehouses')).rows
  fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),before,warehouseStates:rows,carrierPickups:remote}),{mode:0o600,flag:'wx'})
  console.log('BACKUP_READY',JSON.stringify({warehouses:rows.length,carrierPickups:remote.length}))
  const report=await wh.syncAllShiprocketWarehouses(500,true)
  console.log('RECONCILIATION',JSON.stringify(report))
  assert.equal(report.busy,undefined,'Another sync owns the account lock; retry after it finishes')
  const after=await fingerprints()
  for(const table of ['addresses','pickup_addresses','shipping_rates','shipping_rate_slabs','shipping_rate_cod_slabs','courier_credentials','couriers','choicemee_shadowfax_bookings'])assert.deepEqual(after[table],before[table],`${table} changed; inspect concurrent activity before concluding`)
  console.log('PRESERVED','Saved addresses, warehouse links, rates, credentials, couriers and Shadowfax booking journal unchanged')
  const status=await wh.shiprocketWarehouseStatus()
  console.log('FINAL_STATUS',JSON.stringify({total:status.total,counts:status.counts,complete:status.counts.confirmed===status.total}))
  const errors={}
  for(const row of status.warehouses.filter(r=>r.state!=='confirmed'))errors[row.last_error||row.state]=(errors[row.last_error||row.state]||0)+1
  console.log('REMAINING_ERRORS',JSON.stringify(errors))
  fs.writeFileSync(`${backup}.after.json`,JSON.stringify({at:new Date().toISOString(),after,status}),{mode:0o600,flag:'wx'})
})().then(()=>finish(0)).catch(error=>{console.error('RECONCILIATION_FAILED',error.name==='ShiprocketError'?error.message:error.message);finish(1)})
function finish(code){void pool.end();void wh.shiprocketWarehousePool.end();void integration.shiprocketBookingLockPool.end();setTimeout(()=>process.exit(code),250)}
