import { createHash, randomBytes } from 'node:crypto'

const VERIFIER_BYTES = 48 // base64url → 64 chars, inside the 43-128 PKCE range
const STATE_BYTES = 32

/** PKCE code verifier: base64url uses only unreserved characters. */
export function codeVerifier(): string {
  return randomBytes(VERIFIER_BYTES).toString('base64url')
}

/** TikTok desktop apps expect the SHA256 of the verifier hex-encoded, not base64url. */
export function codeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('hex')
}

/** Anti-CSRF state for the OAuth round trip. */
export function randomState(): string {
  return randomBytes(STATE_BYTES).toString('base64url')
}
