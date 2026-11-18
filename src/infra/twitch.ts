const VOD_ID_PATTERN = /^\d{5,12}$/
const VOD_PATH_PATTERN = /^\/videos\/(\d{5,12})\/?$/
const TWITCH_HOSTS: ReadonlySet<string> = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'])

function invalid(input: string): Error {
  return new Error(`Invalid Twitch VOD: "${input}". Use https://www.twitch.tv/videos/<id> or the numeric id.`)
}

function parseUrl(input: string): URL | null {
  try {
    return new URL(input)
  } catch {
    return null
  }
}

/** Accepts a VOD id or URL and returns only the validated numeric id. */
export function parseVodId(input: string): string {
  const trimmed = input.trim()
  if (VOD_ID_PATTERN.test(trimmed)) return trimmed

  const url = parseUrl(trimmed)
  if (!url || url.protocol !== 'https:' || !TWITCH_HOSTS.has(url.hostname)) throw invalid(trimmed)

  const match = VOD_PATH_PATTERN.exec(url.pathname)
  if (!match?.[1]) throw invalid(trimmed)
  return match[1]
}

/** Canonical URL rebuilt from a validated id: user input never reaches external tools verbatim. */
export function vodUrl(vodId: string): string {
  return `https://www.twitch.tv/videos/${parseVodId(vodId)}`
}
