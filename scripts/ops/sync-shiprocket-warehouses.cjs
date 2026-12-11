// Explicit, resumable backfill. Only pickup-address APIs; never creates orders/AWBs.
const path = require('path')
const backend = process.env.CHOICEMEE_STAGED_BACKEND || path.resolve(__dirname, '../../apps/backend')
const { syncAllShiprocketWarehouses, shiprocketWarehouseStatus, shiprocketWarehousePool } = require(path.join(backend, 'dist/models/services/shiprocketWarehouse.service'))
const { pool } = require(path.join(backend, 'dist/models/client'))
const { shiprocketBookingLockPool } = require(path.join(backend, 'dist/models/services/shiprocketIntegration.service'))
;(async () => {
  if (process.argv.includes('--apply')) console.log('SYNC', JSON.stringify(await syncAllShiprocketWarehouses(500, process.argv.includes('--recheck-invalid'))))
  const status = await shiprocketWarehouseStatus()
  console.log('STATUS', JSON.stringify({ total: status.total, counts: status.counts }))
  for (const row of status.warehouses.filter(row => row.state !== 'confirmed')) console.log('NEEDS_ATTENTION', JSON.stringify(row))
})().then(() => { void pool.end(); void shiprocketBookingLockPool.end(); void shiprocketWarehousePool.end(); setTimeout(() => process.exit(0), 250) }).catch(error => {
  console.error('Warehouse sync failed:', error.name === 'ShiprocketError' ? error.message : 'Database or service unavailable.')
  void pool.end(); void shiprocketBookingLockPool.end(); void shiprocketWarehousePool.end(); setTimeout(() => process.exit(1), 250)
})
