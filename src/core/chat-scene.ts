/**
 * Chat in scene: the real messages written right after the peak, cleaned up and grouped into a few cards
 * ("NOOO ×48"). Nothing that names, links or insults anyone reaches the video.
 */

export interface ChatCard {
  readonly text: string
  readonly count: number
}

export const MAX_CARDS = 5
/** Longer messages do not fit a card at a readable size. */
const MAX_CHARS = 22
const MIN_CHARS = 2

const MENTION = /@\S+/
const LINK = /\S+\.(?:tv|com|it|net|org|gg|ly)\b|https?:\/\//i
const COMMAND = /^!/
/** Letters, digits and plain punctuation: emoji and symbols would render as boxes in the brand font. */
const NOT_PLAIN = /[^\p{L}\p{N}\s!?.,'’-]/gu
/** Stems, matched anywhere in the lower-cased message: cheap and deliberately broad. */
const BLOCKED = [
  'stronz', 'coglion', 'cazz', 'merd', 'vaffanc', 'puttan', 'troia', 'frocio', 'finocchi', 'negr', 'ritardat',
  'mongol', 'handicapp', 'fuck', 'shit', 'bitch', 'fag', 'nigg', 'retard', 'whore', 'slut', 'cunt',
]

/** The text a card shows, or null when the message must not appear. */
function readable(message: string): string | null {
  if (MENTION.test(message) || LINK.test(message) || COMMAND.test(message.trim())) return null
  const text = message.replace(NOT_PLAIN, '').replace(/\s+/g, ' ').trim()
  if (text.length < MIN_CHARS || text.length > MAX_CHARS) return null
  const lower = text.toLocaleLowerCase('it-IT')
  return BLOCKED.some((stem) => lower.includes(stem)) ? null : text
}

/** Any run of "ahah", "HAHAHA" or "jajaja" is the same laugh. */
const LAUGH = /^(?=.*[aeiou])(?=.*[hj])[ahjeiou ]{4,}$/

/** "NOOO!", "nooooo" and "Nooo" are the same reaction. */
function keyOf(text: string): string {
  const plain = text.toLocaleLowerCase('it-IT').replace(/[!?.,'’-]+/g, '').trim()
  if (LAUGH.test(plain)) return 'ahah'
  return plain.replace(/(\p{L})\1{3,}/gu, '$1$1$1')
}

interface Group {
  readonly text: string
  readonly count: number
  readonly first: number
}

/** The most repeated messages, at most MAX_CARDS, in the order the chat first wrote them. */
export function chatCards(messages: readonly string[]): ChatCard[] {
  const groups = messages.reduce((acc, message, index) => {
    const text = readable(message)
    if (text === null) return acc
    const key = keyOf(text)
    if (key.length === 0) return acc
    const seen = acc.get(key)
    return new Map(acc).set(key, seen ? { ...seen, count: seen.count + 1 } : { text, count: 1, first: index })
  }, new Map<string, Group>())
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .slice(0, MAX_CARDS)
    .sort((a, b) => a.first - b.first)
    .map(({ text, count }) => ({ text, count }))
}
