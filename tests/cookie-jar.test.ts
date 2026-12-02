import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dropCookieJar, hasCookieJar, keepTwitchCookies, prepareCookieJar, sealCookieJar } from '../src/infra/cookie-jar.ts'

const line = (domain: string, name: string): string => [domain, 'TRUE', '/', 'TRUE', '0', name, 'secret'].join('\t')

const browserDump = [
  '# Netscape HTTP Cookie File',
  '',
  line('.twitch.tv', 'auth-token'),
  line('#HttpOnly_.twitch.tv', 'persistent'),
  line('www.twitch.tv', 'api_token'),
  line('.google.com', 'SID'),
  line('.nottwitch.tv', 'trap'),
  line('#HttpOnly_.github.com', 'user_session'),
].join('\n')

describe('keepTwitchCookies', () => {
  it('keeps only Twitch cookies, so the jar never holds the sessions of other sites', () => {
    const kept = keepTwitchCookies(browserDump)

    expect(kept).toContain('auth-token')
    expect(kept).toContain('persistent')
    expect(kept).toContain('api_token')
    expect(kept).not.toContain('google')
    expect(kept).not.toContain('trap')
    expect(kept).not.toContain('github')
    expect(kept.startsWith('# Netscape HTTP Cookie File')).toBe(true)
  })

  it('drops stray lines that are neither comments nor cookies', () => {
    expect(keepTwitchCookies(`${browserDump}\nleftover google.com SID`)).not.toContain('leftover')
  })
})

describe('cookie jar on disk', () => {
  let dir: string
  let jar: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-jar-'))
    jar = join(dir, '.twitch', 'cookies.txt')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('creates an owner-only folder for the jar', async () => {
    await prepareCookieJar(jar)

    expect((await stat(join(dir, '.twitch'))).mode & 0o777).toBe(0o700)
  })

  it('seals the jar: Twitch cookies only, readable by the owner only', async () => {
    await prepareCookieJar(jar)
    await writeFile(jar, browserDump, { mode: 0o644 })

    await sealCookieJar(jar)

    expect(await readFile(jar, 'utf8')).not.toContain('google')
    expect((await stat(jar)).mode & 0o777).toBe(0o600)
  })

  it('tells whether a saved session exists and drops it', async () => {
    expect(await hasCookieJar(jar)).toBe(false)
    await sealCookieJar(jar) // missing jar: nothing to seal, no error

    await prepareCookieJar(jar)
    await writeFile(jar, browserDump)
    expect(await hasCookieJar(jar)).toBe(true)

    await dropCookieJar(jar)
    expect(await hasCookieJar(jar)).toBe(false)
  })

  it('treats a jar without Twitch cookies as no saved session', async () => {
    await prepareCookieJar(jar)
    await writeFile(jar, '# Netscape HTTP Cookie File\n')

    expect(await hasCookieJar(jar)).toBe(false)
  })

  it('replaces the jar in one step, leaving no temporary file behind', async () => {
    await prepareCookieJar(jar)
    await writeFile(jar, browserDump)

    await sealCookieJar(jar)

    expect(await readdir(join(dir, '.twitch'))).toEqual(['cookies.txt'])
  })
})
