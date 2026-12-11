import { Request, Response } from 'express'
import { pool } from '../../models/client'
import { getShadowfaxConfig } from '../../models/services/shadowfaxIntegration.service'
import { pollShadowfaxTracking } from '../../crons/shadowfaxTracking'
import { authenticateShadowfaxWebhook, normalizeShadowfaxWebhooks, ShadowfaxWebhookEnvironment,
  shadowfaxWebhookBasicCredentials, storeShadowfaxWebhooks } from '../../models/services/couriers/shadowfaxWebhook'

type Dependencies = {
  env: Record<string, string | undefined>
  legacySecret: () => Promise<string>
  store: (environment: ShadowfaxWebhookEnvironment, events: ReturnType<typeof normalizeShadowfaxWebhooks>) => Promise<{ inserted: number; pending: boolean }>
  reconcile: () => Promise<any>
}

export function createShadowfaxWebhookHandler(environment: ShadowfaxWebhookEnvironment, overrides: Partial<Dependencies> = {}) {
  const dependencies: Dependencies = {
    env: process.env,
    legacySecret: async () => (await getShadowfaxConfig()).webhookSecret || '',
    store: (environment, events) => storeShadowfaxWebhooks(pool, environment, events),
    reconcile: pollShadowfaxTracking,
    ...overrides,
  }
  return async (req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    const authorization = req.get('authorization') || ''
    const legacyHeader = req.get('x-shadowfax-webhook-secret') || ''
    // Basic Auth is checked without a database lookup. Only legacy registrations need one.
    const basicConfigured = shadowfaxWebhookBasicCredentials(environment, dependencies.env).configured
    const legacySecret = environment === 'production' && (!basicConfigured || (!authorization && !!legacyHeader))
      ? await dependencies.legacySecret() : ''
    const authentication = authenticateShadowfaxWebhook(environment, authorization, legacyHeader, legacySecret, dependencies.env)
    if (!authentication.configured) return res.status(503).json({ success: false, message: 'Shadowfax callbacks are not configured.' })
    if (!authentication.valid) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Shadowfax callbacks", charset="UTF-8"')
      return res.status(401).json({ success: false })
    }
    let events: ReturnType<typeof normalizeShadowfaxWebhooks>
    try { events = normalizeShadowfaxWebhooks(req.body, environment) }
    catch { return res.status(400).json({ success: false, message: 'A valid Shadowfax JSON event is required.' }) }
    const receipt = await dependencies.store(environment, events)
    // Do not acknowledge an event before durable storage. No remote carrier call blocks receipt.
    res.status(200).json({ success: true, received: events.length, duplicate: receipt.inserted === 0 })
    if (environment === 'production' && receipt.pending) setImmediate(() => {
      dependencies.reconcile().catch(() => console.warn('[Shadowfax] Callback processing deferred to scheduled reconciliation.'))
    })
    return res
  } catch {
    return res.status(503).json({ success: false, message: 'Callback could not be stored. Tracking reconciliation will recover missed updates.' })
  }
  }
}

export const shadowfaxWebhookHandler = createShadowfaxWebhookHandler('production')
export const shadowfaxStagingWebhookHandler = createShadowfaxWebhookHandler('staging')
