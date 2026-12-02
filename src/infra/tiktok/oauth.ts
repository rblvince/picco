import { z } from 'zod'
import { readJson, shortDetail, TikTokError, type HttpDeps } from './http.ts'

export interface TikTokApp {
  readonly clientKey: string
  readonly clientSecret: string
  readonly redirectUri: string
}

export interface TikTokTokens {
  readonly accessToken: string
  readonly refreshToken: string
  readonly openId: string
  readonly scope: string
  /** Epoch milliseconds. */
  readonly expiresAt: number
  readonly refreshExpiresAt: number
}

export const SCOPES = 'user.info.basic,video.upload'
const AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/'
const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/'
const REVOKE_URL = 'https://open.tiktokapis.com/v2/oauth/revoke/'
const MS_PER_SECOND = 1000

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  open_id: z.string().min(1),
  scope: z.string(),
  expires_in: z.number().positive(),
  refresh_expires_in: z.number().positive(),
})

const oauthErrorSchema = z.object({ error: z.string().min(1), error_description: z.string().optional() })

export function authorizeUrl(app: TikTokApp, pkce: { readonly state: string; readonly challenge: string }): string {
  const params = new URLSearchParams({
    client_key: app.clientKey,
    scope: SCOPES,
    response_type: 'code',
    redirect_uri: app.redirectUri,
    state: pkce.state,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
  })
  return `${AUTHORIZE_URL}?${params.toString()}`
}

async function postForm(url: string, form: Record<string, string>, deps: HttpDeps): Promise<unknown> {
  const response = await deps.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams(form).toString(),
  })
  const body = await readJson(response)
  const oauthError = oauthErrorSchema.safeParse(body)
  if (oauthError.success) {
    throw new TikTokError(oauthError.data.error, response.status, shortDetail(oauthError.data.error_description))
  }
  if (!response.ok) throw new TikTokError(`http_${response.status}`, response.status)
  return body
}

function toTokens(body: unknown, now: number): TikTokTokens {
  const parsed = tokenSchema.safeParse(body)
  if (!parsed.success) throw new TikTokError('bad_response', 200, 'unexpected token response')
  const t = parsed.data
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    openId: t.open_id,
    scope: t.scope,
    expiresAt: now + t.expires_in * MS_PER_SECOND,
    refreshExpiresAt: now + t.refresh_expires_in * MS_PER_SECOND,
  }
}

export async function exchangeCode(
  app: TikTokApp,
  grant: { readonly code: string; readonly verifier: string },
  deps: HttpDeps,
): Promise<TikTokTokens> {
  const body = await postForm(
    TOKEN_URL,
    {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      code: grant.code,
      grant_type: 'authorization_code',
      redirect_uri: app.redirectUri,
      code_verifier: grant.verifier,
    },
    deps,
  )
  return toTokens(body, deps.now())
}

export async function refreshTokens(app: TikTokApp, refreshToken: string, deps: HttpDeps): Promise<TikTokTokens> {
  const body = await postForm(
    TOKEN_URL,
    {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    },
    deps,
  )
  return toTokens(body, deps.now())
}

export async function revokeToken(app: TikTokApp, accessToken: string, deps: HttpDeps): Promise<void> {
  await postForm(REVOKE_URL, { client_key: app.clientKey, client_secret: app.clientSecret, token: accessToken }, deps)
}
