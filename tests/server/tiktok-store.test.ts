import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TikTokTokens } from '../../src/infra/tiktok/oauth.ts'
import { fileTokenStore } from '../../src/server/tiktok-store.ts'

export const sampleTokens: TikTokTokens = {
  accessToken: 'act.abc',
  refreshToken: 'rft.def',
  openId: 'open-1',
  scope: 'user.info.basic,video.upload',
  expiresAt: 2_000_000,
  refreshExpiresAt: 9_000_000,
}

describe('fileTokenStore', () => {
  let dir: string

  beforeEach(async () => {
    dir = join(await mkdtemp(join(tmpdir(), 'picco-token-')), '.tiktok')
  })

  afterEach(async () => {
    await rm(join(dir, '..'), { recursive: true, force: true })
  })

  it('returns null when nothing is saved', async () => {
    expect(await fileTokenStore(dir).load()).toBeNull()
  })

  it('saves and loads tokens in an owner-only file', async () => {
    const store = fileTokenStore(dir)
    await store.save(sampleTokens)

    expect(await store.load()).toEqual(sampleTokens)
    expect((await stat(join(dir, 'token.json'))).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
  })

  it('treats a corrupt or tampered file as disconnected', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'token.json'), '{"accessToken": 42}')
    expect(await fileTokenStore(dir).load()).toBeNull()
    await writeFile(join(dir, 'token.json'), 'not json')
    expect(await fileTokenStore(dir).load()).toBeNull()
  })

  it('clears the saved tokens', async () => {
    const store = fileTokenStore(dir)
    await store.save(sampleTokens)
    await store.clear()
    expect(await store.load()).toBeNull()
    await store.clear()
  })

  it('overwrites atomically without leaving temp files', async () => {
    const store = fileTokenStore(dir)
    await store.save(sampleTokens)
    await store.save({ ...sampleTokens, accessToken: 'act.new' })
    expect(JSON.parse(await readFile(join(dir, 'token.json'), 'utf8')).accessToken).toBe('act.new')
    const { readdir } = await import('node:fs/promises')
    expect(await readdir(dir)).toEqual(['token.json'])
  })
})
