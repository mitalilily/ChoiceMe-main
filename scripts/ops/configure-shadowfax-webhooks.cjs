// Run on the VPS with JSON credentials on stdin; never commit them or print their values.
// Defaults to dry-run. --apply changes ONLY these Shadowfax environment keys, with protected backups.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const req = createRequire('/opt/choicemee/source/apps/backend/package.json')
const dotenv = req('dotenv')
const input = JSON.parse(fs.readFileSync(0, 'utf8'))
const values = {
  SHADOWFAX_WEBHOOK_USERNAME: input.productionUsername,
  SHADOWFAX_WEBHOOK_PASSWORD: input.productionPassword,
  SHADOWFAX_STAGING_WEBHOOK_USERNAME: input.stagingUsername,
  SHADOWFAX_STAGING_WEBHOOK_PASSWORD: input.stagingPassword,
  SHADOWFAX_ENABLED: input.enableBooking === true ? 'true' : 'false',
}
if (typeof input.enableBooking !== 'boolean') throw new Error('Explicit enableBooking boolean is required.')
for (const [key, value] of Object.entries(values)) {
  if (typeof value !== 'string' || !value || value.length > 255 || /[\r\n'\x00]/.test(value)) throw new Error(`Invalid ${key}.`)
  if (key.endsWith('USERNAME') && /:/.test(value)) throw new Error(`Invalid ${key}.`)
  if (key.endsWith('PASSWORD') && value.length < 8) throw new Error(`Invalid ${key}.`)
}
const allowed = new Set(Object.keys(values))
const withoutShadowfax = object => Object.fromEntries(Object.entries(object).filter(([key]) => !allowed.has(key)))
const targets = ['/opt/choicemee/shared/backend.env', '/opt/choicemee/source/apps/backend/.env.production']
const planned = targets.map(file => {
  const exists = fs.existsSync(file)
  if (exists) {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Expected a regular environment file; inspect links manually.')
  }
  const original = exists ? fs.readFileSync(file, 'utf8') : ''
  const before = dotenv.parse(original)
  if (file === targets[0] && !before.DATABASE_URL) throw new Error('Existing shared database URL is missing; refusing configuration change.')
  const newline = original.includes('\r\n') ? '\r\n' : '\n'
  let updated = original
  for (const [key, value] of Object.entries(values)) {
    const expression = new RegExp(`^(?:export\\s+)?${key}=[^\\r\\n]*(?:\\r?\\n|$)`, 'gm')
    updated = updated.replace(expression, '')
    if (!updated.endsWith('\n')) updated += newline
    updated += `${key}='${value}'${newline}`
  }
  const after = dotenv.parse(updated)
  assert.deepEqual(withoutShadowfax(after), withoutShadowfax(before), 'Non-Shadowfax settings must stay identical')
  for (const [key, value] of Object.entries(values)) assert.equal(after[key], value)
  return { file, exists, original, updated, beforeHash: createHash('sha256').update(original).digest('hex') }
})
const apply = process.argv.includes('--apply')
if (apply) {
  const backup = `/opt/choicemee/backups/shadowfax-webhooks-${Date.now()}`
  fs.mkdirSync(backup, { mode: 0o700 })
  for (const [index, item] of planned.entries()) if (item.exists) fs.writeFileSync(path.join(backup, `${index}-backend.env`), item.original, { mode: 0o600, flag: 'wx' })
  fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify(planned.map(({ file, exists, beforeHash }, index) => ({ file, existed: exists, beforeHash, backup: exists ? `${index}-backend.env` : null })), null, 2), { mode: 0o600 })
  try {
    for (const item of planned) {
      // Refuse to overwrite a concurrent operator edit.
      assert.equal(fs.existsSync(item.file), item.exists, 'Concurrent environment file creation/removal')
      if (item.exists) assert.equal(createHash('sha256').update(fs.readFileSync(item.file)).digest('hex'), item.beforeHash)
      const temporary = `${item.file}.shadowfax-${randomUUID()}`
      fs.writeFileSync(temporary, item.updated, { mode: 0o600, flag: 'wx' })
      fs.renameSync(temporary, item.file)
    }
  } catch (error) {
    // The caller receives the backup location for deliberate recovery; never silently overwrite a concurrent edit.
    console.error(`Configuration incomplete. Protected backup: ${backup}`)
    throw error
  }
  console.log(JSON.stringify({ applied: true, backup, changedKeys: [...allowed], nonShadowfaxSettingsUnchanged: true, enableBooking: input.enableBooking }))
} else console.log(JSON.stringify({ applied: false, changedKeys: [...allowed], nonShadowfaxSettingsUnchanged: true, enableBooking: input.enableBooking }))
