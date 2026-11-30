import { describe, expect, it } from 'vitest'
import { TikTokError } from '../../src/infra/tiktok/http.ts'
import { authorizeUrl, exchangeCode, refreshTokens, revokeToken, type TikTokApp } from '../../src/infra/tiktok/oauth.ts'
import { fakeFetch, formBody, json } from './fake-fetch.ts'

const app: TikTokApp = {
  clientKey: 'ckey123',
  clientSecret: 'csecret456',
  redirectUri: 'http://127.0.0.1:5174/auth/tiktok/callback/',
}
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0)

const tokenResponse = {
  access_token: 'act.abc',
  expires_in: 86400,
  open_id: 'open-1',
  refresh_expires_in: 31536000,
  refresh_token: 'rft.def',
  scope: 'user.info.basic,video.upload',
  token_type: 'Bearer',
}

describe('authorizeUrl', () => {
  it('builds the v2 authorize URL with PKCE and the upload scope', () => {
    const url = new URL(authorizeUrl(app, { state: 'st4te', challenge: 'c0ffee' }))
    expect(`${url.origin}${url.pathname}`).toBe('https://www.tiktok.com/v2/auth/authorize/')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_key: 'ckey123',
      scope: 'user.info.basic,video.upload',
      response_type: 'code',
      redirect_uri: app.redirectUri,
      state: 'st4te',
      code_challenge: 'c0ffee',
      code_challenge_method: 'S256',
    })
  })

  it('never puts the client secret in the URL', () => {
    expect(authorizeUrl(app, { state: 's', challenge: 'c' })).not.toContain('csecret456')
  })
})

describe('exchangeCode', () => {
  it('posts a form with the code and verifier and returns absolute expiries', async () => {
    const fetch = fakeFetch(json(tokenResponse))
    const tokens = await exchangeCode(app, { code: 'the-code', verifier: 'the-verifier' }, { fetch, now: () => NOW })

    const [call] = fetch.calls
    expect(call?.url).toBe('https://open.tiktokapis.com/v2/oauth/token/')
    expect(call?.init.method).toBe('POST')
    expect(new Headers(call?.init.headers).get('Content-Type')).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(formBody(call?.init ?? {}))).toEqual({
      client_key: 'ckey123',
      client_secret: 'csecret456',
      code: 'the-code',
      grant_type: 'authorization_code',
      redirect_uri: app.redirectUri,
      code_verifier: 'the-verifier',
    })
    expect(tokens).toEqual({
      accessToken: 'act.abc',
      refreshToken: 'rft.def',
      openId: 'open-1',
      scope: 'user.info.basic,video.upload',
      expiresAt: NOW + 86_400_000,
      refreshExpiresAt: NOW + 31_536_000_000,
    })
  })

  it('throws a TikTokError with the OAuth error code', async () => {
    const fetch = fakeFetch(json({ error: 'invalid_grant', error_description: 'Code expired', log_id: 'x' }, 400))
    const error = await exchangeCode(app, { code: 'old', verifier: 'v' }, { fetch, now: () => NOW }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TikTokError)
    expect(String(error)).toMatch(/invalid_grant/)
  })

  it('rejects a malformed token response', async () => {
    const fetch = fakeFetch(json({ access_token: 'only-this' }))
    await expect(exchangeCode(app, { code: 'c', verifier: 'v' }, { fetch, now: () => NOW })).rejects.toThrow(/unexpected/i)
  })

  it('never leaks the client secret in error messages', async () => {
    const fetch = fakeFetch(new Response('<html>gateway down</html>', { status: 502 }))
    const error = await exchangeCode(app, { code: 'c', verifier: 'v' }, { fetch, now: () => NOW }).catch((e: unknown) => e)
    expect(String(error)).not.toContain('csecret456')
  })
})

describe('refreshTokens', () => {
  it('uses the refresh_token grant', async () => {
    const fetch = fakeFetch(json({ ...tokenResponse, access_token: 'act.new' }))
    const tokens = await refreshTokens(app, 'rft.def', { fetch, now: () => NOW })
    expect(Object.fromEntries(formBody(fetch.calls[0]?.init ?? {}))).toEqual({
      client_key: 'ckey123',
      client_secret: 'csecret456',
      grant_type: 'refresh_token',
      refresh_token: 'rft.def',
    })
    expect(tokens.accessToken).toBe('act.new')
  })
})

describe('revokeToken', () => {
  it('posts the token to the revoke endpoint', async () => {
    const fetch = fakeFetch(json({}))
    await revokeToken(app, 'act.abc', { fetch, now: () => NOW })
    expect(fetch.calls[0]?.url).toBe('https://open.tiktokapis.com/v2/oauth/revoke/')
    expect(Object.fromEntries(formBody(fetch.calls[0]?.init ?? {}))).toEqual({
      client_key: 'ckey123',
      client_secret: 'csecret456',
      token: 'act.abc',
    })
  })
})
