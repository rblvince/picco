import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Saved Twitch session for yt-dlp (Netscape cookie file).
 * Reading cookies from the browser on macOS asks the Keychain every time; a saved jar asks once.
 * yt-dlp dumps every browser cookie into the jar, so it is filtered down to Twitch right after.
 */

const OWNER_ONLY_DIR = 0o700
const OWNER_ONLY_FILE = 0o600
const HTTP_ONLY_PREFIX = '#HttpOnly_'
const TWITCH_DOMAIN = /^\.?(?:[\w-]+\.)*twitch\.tv$/i

function isTwitchCookie(line: string): boolean {
  const field = line.split('\t')[0] ?? ''
  const domain = field.startsWith(HTTP_ONLY_PREFIX) ? field.slice(HTTP_ONLY_PREFIX.length) : field
  return TWITCH_DOMAIN.test(domain)
}

const isCookieLine = (line: string): boolean => line.includes('\t') && (!line.startsWith('#') || line.startsWith(HTTP_ONLY_PREFIX))
const isCommentOrBlank = (line: string): boolean => line.trim() === '' || (line.startsWith('#') && !line.startsWith(HTTP_ONLY_PREFIX))

/** Keeps comments and Twitch cookies; drops the cookies of every other site and any stray line. */
export function keepTwitchCookies(netscape: string): string {
  return netscape
    .split('\n')
    .filter((line) => isCommentOrBlank(line) || (isCookieLine(line) && isTwitchCookie(line)))
    .join('\n')
}

async function readJar(jar: string): Promise<string | null> {
  try {
    return await readFile(jar, 'utf8')
  } catch {
    return null
  }
}

/** True when a saved session with at least one Twitch cookie exists. */
export async function hasCookieJar(jar: string): Promise<boolean> {
  const content = await readJar(jar)
  return content !== null && content.split('\n').some((line) => isCookieLine(line) && isTwitchCookie(line))
}

/** Creates the owner-only folder yt-dlp writes the jar into. */
export async function prepareCookieJar(jar: string): Promise<void> {
  const dir = dirname(jar)
  await mkdir(dir, { recursive: true, mode: OWNER_ONLY_DIR })
  await chmod(dir, OWNER_ONLY_DIR)
}

/**
 * Filters the jar to Twitch cookies and makes it owner-only; a missing jar is left alone.
 * The filtered copy is written beside the jar and renamed over it, so a crash never leaves it half written.
 */
export async function sealCookieJar(jar: string): Promise<void> {
  const content = await readJar(jar)
  if (content === null) return
  const sealed = `${jar}.sealing`
  await writeFile(sealed, keepTwitchCookies(content), { mode: OWNER_ONLY_FILE })
  await chmod(sealed, OWNER_ONLY_FILE)
  await rename(sealed, jar)
}

export async function dropCookieJar(jar: string): Promise<void> {
  await rm(jar, { force: true })
}
