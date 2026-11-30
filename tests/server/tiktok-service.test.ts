import { describe, expect, it } from 'vitest'
import type { TikTokApp, TikTokTokens } from '../../src/infra/tiktok/oauth.ts'
import { HttpError } from '../../src/server/errors.ts'
import { createTikTokService } from '../../src/server/tiktok-service.ts'
import type { TokenStore } from '../../src/server/tiktok-store.ts'
import { apiOk, fakeFetch, formBody, json } from '../tiktok/fake-fetch.ts'

const app: TikTokApp = { clientKey: 'ck', clientSecret: 'cs', redirectUri: 'http://127.0.0.1:5174/auth/tiktok/callback/' }
const HOUR = 3_600_000

const tokenBody = (access = 'act.new', scope = 'user.info.basic,video.upload') => ({
  access_token: access,
  refresh_token: 'rft.new',
  open_id: 'o',
  scope,
  expires_in: 86400,
  refresh_expires_in: 31536000,
})

type MemoryStore = TokenStore & { current: TikTokTokens | null }

function memoryStore(initial: TikTokTokens | null = null): MemoryStore {
  const store: MemoryStore = {
    current: initial,
    load: async () => store.current,
    save: async (tokens: TikTokTokens) => {
      store.current = tokens
    },
    clear: async () => {
      store.current = null
    },
  }
  return store
}

const tokens = (overrides: Partial<TikTokTokens> = {}): TikTokTokens => ({
  accessToken: 'act.old',
  refreshToken: 'rft.old',
  openId: 'o',
  scope: 'user.info.basic,video.upload',
  expiresAt: 10 * HOUR,
  refreshExpiresAt: 1000 * HOUR,
  ...overrides,
})

function setup(options: { store?: MemoryStore; responses?: Response[] } = {}) {
  const store = options.store ?? memoryStore()
  const fetch = fakeFetch(...(options.responses ?? []))
  let now = 0
  const service = createTikTokService({
    app,
    store,
    http: { fetch, now: () => now },
    pkce: { verifier: () => 'verifier-xyz', challenge: (v) => `challenge(${v})`, state: () => `state-${now}` },
  })
  return {
    service,
    store,
    fetch,
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe('TikTok service: connect', () => {
  it('builds an authorize URL bound to a fresh state and PKCE challenge', () => {
    const { service } = setup()
    const url = new URL(service.startConnect())
    expect(url.searchParams.get('state')).toBe('state-0')
    expect(url.searchParams.get('code_challenge')).toBe('challenge(verifier-xyz)')
  })

  it('exchanges the code with the matching verifier and saves the tokens', async () => {
    const { service, store, fetch } = setup({ responses: [json(tokenBody())] })
    service.startConnect()
    await service.finishConnect('state-0', 'auth-code')

    expect(formBody(fetch.calls[0]?.init ?? {}).get('code_verifier')).toBe('verifier-xyz')
    expect(store.current?.accessToken).toBe('act.new')
  })

  it('rejects unknown, reused and expired states', async () => {
    const { service, advance } = setup({ responses: [json(tokenBody())] })
    await expect(service.finishConnect('forged', 'c')).rejects.toBeInstanceOf(HttpError)

    service.startConnect()
    await service.finishConnect('state-0', 'c')
    await expect(service.finishConnect('state-0', 'c')).rejects.toThrow(/scaduta|non valida/)

    advance(1)
    service.startConnect()
    advance(11 * 60_000)
    await expect(service.finishConnect('state-1', 'c')).rejects.toThrow(/scaduta|non valida/)
  })

  it('refuses a grant without the video.upload scope', async () => {
    const { service, store } = setup({ responses: [json(tokenBody('act', 'user.info.basic'))] })
    service.startConnect()
    await expect(service.finishConnect('state-0', 'c')).rejects.toThrow(/video\.upload/)
    expect(store.current).toBeNull()
  })
})

describe('TikTok service: access token', () => {
  it('fails with 401 when not connected', async () => {
    const { service } = setup()
    await expect(service.accessToken()).rejects.toMatchObject({ status: 401 })
  })

  it('returns the stored token while it is fresh', async () => {
    const { service, fetch } = setup({ store: memoryStore(tokens()) })
    expect(await service.accessToken()).toBe('act.old')
    expect(fetch.calls).toHaveLength(0)
  })

  it('refreshes a token close to expiry, once even under concurrent calls', async () => {
    const { service, store, fetch } = setup({
      store: memoryStore(tokens({ expiresAt: 60_000 })),
      responses: [json(tokenBody('act.refreshed'))],
    })
    const [a, b] = await Promise.all([service.accessToken(), service.accessToken()])
    expect([a, b]).toEqual(['act.refreshed', 'act.refreshed'])
    expect(fetch.calls).toHaveLength(1)
    expect(formBody(fetch.calls[0]?.init ?? {}).get('grant_type')).toBe('refresh_token')
    expect(store.current?.accessToken).toBe('act.refreshed')
  })

  it('disconnects when the refresh token has expired', async () => {
    const { service, store } = setup({ store: memoryStore(tokens({ expiresAt: 0, refreshExpiresAt: 0 })) })
    await expect(service.accessToken()).rejects.toMatchObject({ status: 401 })
    expect(store.current).toBeNull()
  })

  it('disconnects when TikTok refuses the refresh', async () => {
    const { service, store } = setup({
      store: memoryStore(tokens({ expiresAt: 0 })),
      responses: [json({ error: 'invalid_grant', error_description: 'revoked' }, 400)],
    })
    await expect(service.accessToken()).rejects.toMatchObject({ status: 401 })
    expect(store.current).toBeNull()
  })
})

describe('TikTok service: status and disconnect', () => {
  it('reports disconnected without calling TikTok', async () => {
    const { service, fetch } = setup()
    expect(await service.status()).toEqual({ connected: false, user: null })
    expect(fetch.calls).toHaveLength(0)
  })

  it('reports the connected account name', async () => {
    const { service } = setup({
      store: memoryStore(tokens()),
      responses: [apiOk({ user: { display_name: 'Picco Clip Twitch IT', avatar_url: 'https://x.tiktokcdn.com/a' } })],
    })
    expect(await service.status()).toEqual({
      connected: true,
      user: { displayName: 'Picco Clip Twitch IT', avatarUrl: 'https://x.tiktokcdn.com/a' },
    })
  })

  it('stays connected without a name when user info fails', async () => {
    const { service } = setup({ store: memoryStore(tokens()), responses: [json({ error: { code: 'internal_error' } }, 500)] })
    expect(await service.status()).toEqual({ connected: true, user: null })
  })

  it('revokes and forgets the token, even if revoke fails', async () => {
    const { service, store, fetch } = setup({ store: memoryStore(tokens()), responses: [new Response('down', { status: 503 })] })
    await service.disconnect()
    expect(fetch.calls[0]?.url).toContain('/oauth/revoke/')
    expect(store.current).toBeNull()
  })

  it('disconnect is a no-op when not connected', async () => {
    const { service, fetch } = setup()
    await service.disconnect()
    expect(fetch.calls).toHaveLength(0)
  })
})
