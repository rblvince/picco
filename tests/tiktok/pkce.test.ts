import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { codeChallenge, codeVerifier, randomState } from '../../src/infra/tiktok/pkce.ts'

describe('PKCE helpers', () => {
  it('creates a verifier of 43-128 unreserved characters', () => {
    const verifier = codeVerifier()
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(verifier.length).toBeLessThanOrEqual(128)
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/)
  })

  it('creates a fresh verifier every time', () => {
    expect(codeVerifier()).not.toBe(codeVerifier())
  })

  it('hex-encodes the SHA256 of the verifier, as TikTok desktop requires', () => {
    const verifier = 'a'.repeat(64)
    const expected = createHash('sha256').update(verifier).digest('hex')
    expect(codeChallenge(verifier)).toBe(expected)
    expect(codeChallenge(verifier)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('creates unguessable url-safe states', () => {
    const state = randomState()
    expect(state).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(randomState()).not.toBe(state)
  })
})
