/**
 * Chat tokens that signal a hype moment: laughter emotes, hype emotes and explicit "clip" requests.
 * Matched case-insensitively against whole tokens, so "pogo" or "eclipse" never count.
 */
const HYPE_TOKENS: ReadonlySet<string> = new Set([
  'kekw',
  'lul',
  'lulw',
  'omegalul',
  'icant',
  'pog',
  'poggers',
  'pogchamp',
  'pogu',
  'pagman',
  'monkas',
  'monkaw',
  'lmao',
  'lmfao',
  'rofl',
  'xd',
  'wtf',
  'omg',
  'w',
  'clip',
])

const MIN_LAUGH_LENGTH = 4
const LAUGH_PATTERN = /^[ahj]+$/

function isLaughter(token: string): boolean {
  return (
    token.length >= MIN_LAUGH_LENGTH &&
    LAUGH_PATTERN.test(token) &&
    token.includes('a') &&
    (token.includes('h') || token.includes('j'))
  )
}

export function isHypeMessage(text: string): boolean {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => HYPE_TOKENS.has(token) || isLaughter(token))
}
