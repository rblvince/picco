import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { TikTokTokens } from '../infra/tiktok/oauth.ts'

const TOKEN_FILE = 'token.json'
const OWNER_ONLY_DIR = 0o700
const OWNER_ONLY_FILE = 0o600

export interface TokenStore {
  load(): Promise<TikTokTokens | null>
  save(tokens: TikTokTokens): Promise<void>
  clear(): Promise<void>
}

const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  openId: z.string().min(1),
  scope: z.string(),
  expiresAt: z.number(),
  refreshExpiresAt: z.number(),
})

/** Tokens on disk, readable by the owner only. A missing or corrupt file means "not connected". */
export function fileTokenStore(dir: string): TokenStore {
  const file = join(dir, TOKEN_FILE)
  return {
    async load() {
      let raw: string
      try {
        raw = await readFile(file, 'utf8')
      } catch {
        return null
      }
      try {
        const parsed = tokensSchema.safeParse(JSON.parse(raw))
        return parsed.success ? parsed.data : null
      } catch {
        return null
      }
    },
    async save(tokens) {
      await mkdir(dir, { recursive: true, mode: OWNER_ONLY_DIR })
      await chmod(dir, OWNER_ONLY_DIR)
      const tmp = join(dir, `.${TOKEN_FILE}.${randomBytes(6).toString('hex')}.tmp`)
      await writeFile(tmp, JSON.stringify(tokens), { mode: OWNER_ONLY_FILE })
      await rename(tmp, file)
    },
    async clear() {
      await rm(file, { force: true })
    },
  }
}
