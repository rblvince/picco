import express, { type Request, type Response } from 'express'
import { z } from 'zod'
import { ok } from './envelope.ts'
import { HttpError } from './errors.ts'
import type { Publisher } from './publisher.ts'
import { rankSchema } from './schemas.ts'
import type { TikTokService } from './tiktok-service.ts'

export interface TikTokFeature {
  readonly service: TikTokService
  readonly publisher: Publisher
}

const NOT_CONFIGURED = 'TikTok non configurato: aggiungi TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET in .env'
const PARAM_MAX = 2048

const callbackSchema = z.object({
  code: z.string().min(1).max(PARAM_MAX).optional(),
  state: z.string().min(1).max(PARAM_MAX).optional(),
  error: z.string().max(PARAM_MAX).optional(),
})

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** Minimal page shown in the browser tab TikTok redirects to. Only fixed or server-authored text. */
function callbackPage(res: Response, status: number, title: string, detail: string): void {
  res
    .status(status)
    .type('html')
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
    .send(
      `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Picco · TikTok</title>` +
        `<style>body{font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0}` +
        `main{max-width:28rem;text-align:center}</style></head>` +
        `<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main></body></html>`,
    )
}

function requireFeature(feature: TikTokFeature | undefined): TikTokFeature {
  if (!feature) throw new HttpError(503, NOT_CONFIGURED)
  return feature
}

async function handleCallback(feature: TikTokFeature | undefined, req: Request, res: Response): Promise<void> {
  if (!feature) return callbackPage(res, 503, 'TikTok non configurato', NOT_CONFIGURED)
  const query = callbackSchema.safeParse(req.query)
  if (!query.success || query.data.error || !query.data.code || !query.data.state) {
    return callbackPage(res, 400, 'Collegamento non riuscito', 'TikTok non ha autorizzato Picco. Riprova dal pannello TikTok.')
  }
  try {
    await feature.service.finishConnect(query.data.state, query.data.code)
    callbackPage(res, 200, 'Account TikTok collegato', 'Puoi chiudere questa scheda e tornare a Picco.')
  } catch (error: unknown) {
    const known = error instanceof HttpError && error.status < 500
    callbackPage(
      res,
      known ? error.status : 502,
      'Collegamento non riuscito',
      known ? error.message : 'TikTok non ha risposto come previsto. Riprova tra poco.',
    )
  }
}

/** TikTok account and draft publishing. Mounted before the generic API router. */
export function tiktokRouter(feature: TikTokFeature | undefined): express.Router {
  const router = express.Router()

  router.get('/api/tiktok/status', async (_req, res) => {
    if (!feature) return ok(res, { configured: false, connected: false, user: null })
    ok(res, { configured: true, ...(await feature.service.status()) })
  })
  router.post('/api/tiktok/connect', (_req, res) => ok(res, { url: requireFeature(feature).service.startConnect() }))
  router.post('/api/tiktok/disconnect', async (_req, res) => {
    await requireFeature(feature).service.disconnect()
    ok(res, { configured: true, connected: false, user: null })
  })

  router.post('/api/runs/:id/clips/:rank/publish', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    ok(res, await requireFeature(feature).publisher.start(req.params.id, rank), 202)
  })
  router.get('/api/publish', (_req, res) => ok(res, feature ? feature.publisher.list() : []))
  router.get('/api/publish/:id', (req, res) => {
    const job = requireFeature(feature).publisher.get(req.params.id)
    if (!job) throw new HttpError(404, `Publish ${req.params.id} not found`)
    ok(res, job)
  })

  router.get('/auth/tiktok/callback/', (req, res) => handleCallback(feature, req, res))
  return router
}
