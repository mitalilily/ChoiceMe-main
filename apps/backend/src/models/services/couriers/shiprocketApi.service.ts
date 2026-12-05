import axios, { AxiosInstance } from 'axios'
import { createHash } from 'crypto'
import { SHIPROCKET_ENDPOINTS, ShiprocketOperation } from './shiprocketEndpoints'

export type ShiprocketConfig = { email?: string; password?: string; token?: string; webhookSecret?: string }
export class ShiprocketError extends Error {
  constructor(message: string, public statusCode = 502, public ambiguous = false) { super(message); this.name = 'ShiprocketError' }
}
type Input = { path?: Record<string, string | number>; query?: Record<string, any>; body?: any; file?: { buffer: Buffer; name: string; mime?: string } }
const tokens = new Map<string, { token: string; expires: number }>()
const pending = new Map<string, Promise<string>>()
export const SHIPROCKET_BASE = 'https://apiv2.shiprocket.in/v1/external'
export const shiprocketAccountKey = (config: ShiprocketConfig) => createHash('sha256').update(String(config.email || '').trim().toLowerCase() || config.token || '').digest('hex')
export const shiprocketId = (value: unknown) => {
  const id = String(value ?? '')
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new ShiprocketError('Invalid Shiprocket identifier.', 400)
  return id
}
// Expose field names only, never carrier error text (which can contain PII or credentials).
const validationFields = (data: any) => {
  const allowed = new Set(['pickup_location','name','email','phone','address','address_2','city','state','country','pin_code'])
  let errors = data?.errors
  // This carrier sometimes serializes its validation object inside "message".
  if (!errors && typeof data?.message === 'string' && data.message.length < 10000) {
    try { const parsed = JSON.parse(data.message); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) errors = parsed } catch {}
  }
  const fields = Object.keys(errors || {}).filter(key => allowed.has(key))
  const addressErrors = Array.isArray(errors?.address) ? errors.address.join(' ') : String(errors?.address || '')
  if (/house\s*no.*flat\s*no.*road\s*no/i.test(addressErrors)) {
    return ' The warehouse address needs its real house/flat/road number. Edit the saved warehouse address, then retry. No address numbers have been invented.'
  }
  return fields.length ? ` Check fields: ${fields.join(', ')}.` : ''
}
export function assertShiprocketResponse(data: any) {
  if (data?.success === false || data?.status === false || data?.status === 'error' ||
    (Number.isFinite(Number(data?.status_code)) && Number(data.status_code) >= 400) ||
    (data?.errors && Object.keys(data.errors).length)) throw new ShiprocketError(`Shiprocket rejected the request. Review the operation parameters.${validationFields(data)}`, 422)
  return data
}

/** Official fixed-host endpoint registry; never accepts caller-supplied URLs or headers. */
export class ShiprocketApiService {
  constructor(readonly config: ShiprocketConfig, private http: AxiosInstance = axios.create()) {}
  async authorization(force = false): Promise<string> {
    if (this.config.token) return `Bearer ${this.config.token}`
    if (!this.config.email || !this.config.password) throw new ShiprocketError('Shiprocket API credentials are not configured.', 503)
    const key = createHash('sha256').update(`${this.config.email}:${this.config.password}`).digest('hex')
    if (!force && (tokens.get(key)?.expires || 0) > Date.now()) return `Bearer ${tokens.get(key)!.token}`
    let request = pending.get(key)
    if (!request) {
      request = (async () => {
        try {
          const response = await this.http.request({ method: 'POST', url: `${SHIPROCKET_BASE}/auth/login`,
            data: { email: this.config.email, password: this.config.password }, timeout: 20000, maxRedirects: 0 })
          if (!response.data?.token) throw new ShiprocketError('Shiprocket did not return an authentication token.', 502)
          const token = String(response.data.token)
          let expires = Date.now() + 9 * 86400000
          try { const exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp; if (exp) expires = Math.min(expires, Number(exp) * 1000 - 60000) } catch {}
          tokens.set(key, { token, expires }); return token
        } catch (error: any) { throw new ShiprocketError('Shiprocket authentication failed. Check API-user credentials and permissions.', error.response?.status === 401 ? 401 : 502) }
      })()
      pending.set(key, request)
    }
    try { return `Bearer ${await request}` } finally { pending.delete(key) }
  }
  async invoke(operation: ShiprocketOperation | string, input: Input = {}, refreshed = false): Promise<any> {
    const spec = SHIPROCKET_ENDPOINTS.find(item => item.id === operation)
    if (!spec) throw new ShiprocketError('Unknown Shiprocket operation.', 404)
    if (spec.path === '/v1/external/auth/login') { await this.authorization(true); return { authenticated: true } }
    const path = spec.path.replace(/\{([^}]+)\}/g, (_match, key) => encodeURIComponent(shiprocketId(input.path?.[key])))
    let data = input.body
    if (spec.multipart) {
      if (!input.file || !/\.csv$/i.test(input.file.name) || input.file.buffer.length > 16 * 1024 * 1024) throw new ShiprocketError('A CSV file up to 16 MB is required.', 400)
      const form = new FormData()
      form.append('file', new Blob([Uint8Array.from(input.file.buffer)], { type: 'text/csv' }), input.file.name.replace(/[^a-zA-Z0-9_.-]/g, '_'))
      for (const [key, value] of Object.entries(input.body || {})) form.append(key, String(value))
      data = form
    }
    const authorization = await this.authorization()
    try {
      const result = await this.http.request({ method: spec.method, url: `${spec.origin}${path}`, params: input.query,
        data, headers: { Authorization: authorization }, timeout: 25000, maxRedirects: 0, maxBodyLength: 18 * 1024 * 1024, maxContentLength: 20 * 1024 * 1024 })
      const response = assertShiprocketResponse(result.data)
      if (spec.path.endsWith('/auth/logout')) {
        for (const [key, entry] of tokens) if (`Bearer ${entry.token}` === authorization) tokens.delete(key)
      }
      return response
    } catch (error: any) {
      if (error instanceof ShiprocketError) throw error
      // Do not retry mutations or propagate Axios config containing credentials/PII.
      const status = Number(error.response?.status) || 502
      if (status === 401) {
        for (const [key, entry] of tokens) if (`Bearer ${entry.token}` === authorization) tokens.delete(key)
        // Reauthenticate safe reads once. Mutations never replay after an error.
        if (spec.method === 'GET' && !refreshed && !this.config.token) {
          await this.authorization(true)
          return this.invoke(operation, input, true)
        }
      }
      throw new ShiprocketError(`Shiprocket ${spec.name} failed${status === 429 ? ': rate limit reached' : ''}.${validationFields(error.response?.data)}`, status >= 400 && status < 500 ? status : 502, spec.method !== 'GET' && (!error.response || status >= 500))
    }
  }
  couriers() { return this.invoke('couriers-list-of-couriers') }
  serviceability(query: Record<string, any>) { return this.invoke('couriers-check-courier-serviceability', { query }) }
  track(awb: string) { return this.invoke('tracking-get-tracking-through-awb', { path: { awb_code: awb } }) }
  cancel(awb: string) { return this.invoke('shipments-cancel-a-shipment', { body: { awbs: [shiprocketId(awb)] } }) }
}
