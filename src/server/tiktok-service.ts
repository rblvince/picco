import type { HttpDeps } from '../infra/tiktok/http.ts'
import { TikTokError } from '../infra/tiktok/http.ts'
import { authorizeUrl, exchangeCode, refreshTokens, revokeToken, type TikTokApp, type TikTokTokens } from '../infra/tiktok/oauth.ts'
import { codeChallenge, codeVerifier, randomState } from '../infra/tiktok/pkce.ts'
import { fetchUserInfo, type TikTokUser } from '../infra/tiktok/upload.ts'
import { HttpError } from './errors.ts'
import type { TokenStore } from './tiktok-store.ts'

const PENDING_TTL_MS = 10 * 60_000
const MAX_PENDING = 20
/** Refresh a little before expiry so an upload never starts with a dying token. */
const REFRESH_MARGIN_MS = 5 * 60_000
const REQUIRED_SCOPE = 'video.upload'

export interface PkceSource {
  readonly verifier: () => string
  readonly challenge: (verifier: string) => string
  readonly state: () => string
}

export interface TikTokServiceDeps {
  readonly app: TikTokApp
  readonly store: TokenStore
  readonly http: HttpDeps
  readonly pkce?: PkceSource
  readonly logError?: (error: unknown) => void
}

export interface TikTokStatus {
  readonly connected: boolean
  readonly user: TikTokUser | null
}

export interface TikTokService {
  status(): Promise<TikTokStatus>
  /** Returns the TikTok authorize URL; the state is valid once, for 10 minutes. */
  startConnect(): string
  finishConnect(state: string, code: string): Promise<void>
  disconnect(): Promise<void>
  /** A valid access token, refreshed when close to expiry. 401 when not connected. */
  accessToken(): Promise<string>
}

interface Pending {
  readonly verifier: string
  readonly expiresAt: number
}

const defaultPkce: PkceSource = { verifier: codeVerifier, challenge: codeChallenge, state: randomState }
const notConnected = (): HttpError => new HttpError(401, 'Account TikTok non collegato: collegalo dal pannello TikTok')

export function createTikTokService(deps: TikTokServiceDeps): TikTokService {
  const pkce = deps.pkce ?? defaultPkce
  const logError = deps.logError ?? (() => {})
  const pending = new Map<string, Pending>()
  let refreshing: Promise<string> | null = null

  const prunePending = (now: number): void => {
    for (const [state, entry] of pending) if (entry.expiresAt <= now) pending.delete(state)
    while (pending.size >= MAX_PENDING) {
      const oldest = pending.keys().next().value
      if (oldest === undefined) break
      pending.delete(oldest)
    }
  }

  const refresh = async (tokens: TikTokTokens): Promise<string> => {
    if (tokens.refreshExpiresAt <= deps.http.now()) {
      await deps.store.clear()
      throw notConnected()
    }
    try {
      const fresh = await refreshTokens(deps.app, tokens.refreshToken, deps.http)
      await deps.store.save(fresh)
      return fresh.accessToken
    } catch (error: unknown) {
      if (error instanceof TikTokError && error.status >= 400 && error.status < 500) {
        await deps.store.clear()
        throw notConnected()
      }
      throw error
    }
  }

  const accessToken = async (): Promise<string> => {
    const tokens = await deps.store.load()
    if (!tokens) throw notConnected()
    if (tokens.expiresAt - deps.http.now() > REFRESH_MARGIN_MS) return tokens.accessToken
    refreshing ??= refresh(tokens).finally(() => {
      refreshing = null
    })
    return refreshing
  }

  return {
    async status() {
      if (!(await deps.store.load())) return { connected: false, user: null }
      const token = await accessToken().catch(() => null)
      if (token === null) return { connected: false, user: null }
      try {
        return { connected: true, user: await fetchUserInfo(token, deps.http) }
      } catch (error: unknown) {
        logError(error)
        return { connected: true, user: null }
      }
    },

    startConnect() {
      const now = deps.http.now()
      prunePending(now)
      const state = pkce.state()
      const verifier = pkce.verifier()
      pending.set(state, { verifier, expiresAt: now + PENDING_TTL_MS })
      return authorizeUrl(deps.app, { state, challenge: pkce.challenge(verifier) })
    },

    async finishConnect(state, code) {
      const entry = pending.get(state)
      pending.delete(state)
      if (!entry || entry.expiresAt <= deps.http.now()) {
        throw new HttpError(400, 'Sessione di collegamento scaduta o non valida: riprova da Picco')
      }
      const tokens = await exchangeCode(deps.app, { code, verifier: entry.verifier }, deps.http)
      if (!tokens.scope.split(',').includes(REQUIRED_SCOPE)) {
        throw new HttpError(400, `TikTok non ha concesso il permesso ${REQUIRED_SCOPE}: riprova e accettalo`)
      }
      await deps.store.save(tokens)
    },

    async disconnect() {
      const tokens = await deps.store.load()
      if (!tokens) return
      try {
        await revokeToken(deps.app, tokens.accessToken, deps.http)
      } catch (error: unknown) {
        logError(error)
      }
      await deps.store.clear()
    },

    accessToken,
  }
}
