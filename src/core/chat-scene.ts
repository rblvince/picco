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

// ── Chat feed: the live chat for the whole clip ────────────────────────────────────────────────────────────

/** A chat message at its time on the edited clip (output seconds). */
export interface TimedMessage {
  readonly at: number
  readonly text: string
  /** The author as the chat shows it; absent when the export has no name. */
  readonly user?: string
}

export interface FeedLine {
  readonly at: number
  readonly text: string
  readonly user?: string
}

export interface CountStep {
  readonly at: number
  readonly count: number
}

/** The reaction the chat repeated most, with its count as it grows. */
export interface Highlight {
  readonly text: string
  readonly steps: readonly CountStep[]
}

export interface ChatFeed {
  readonly lines: readonly FeedLine[]
  readonly highlight: Highlight | null
}

/** A new line at most this often: thirty messages a second cannot be read, two can. */
export const FEED_EVERY = 0.7
/** Count changes closer than this merge into one. */
const COUNT_STEP = 0.25

interface Keyed {
  readonly at: number
  readonly text: string
  readonly key: string
  readonly user?: string
}

function keyed(messages: readonly TimedMessage[]): Keyed[] {
  return [...messages]
    .sort((a, b) => a.at - b.at)
    .flatMap((message) => {
      const text = readable(message.text)
      const key = text === null ? '' : keyOf(text)
      return text !== null && key.length > 0 ? [{ at: message.at, text, key, ...(message.user && { user: message.user }) }] : []
    })
}

function countSteps(group: readonly Keyed[]): CountStep[] {
  return group.reduce<CountStep[]>((steps, item, index) => {
    const last = steps.at(-1)
    if (last && item.at - last.at < COUNT_STEP) return [...steps.slice(0, -1), { at: last.at, count: index + 1 }]
    return [...steps, { at: item.at, count: index + 1 }]
  }, [])
}

function mostRepeated(items: readonly Keyed[]): readonly Keyed[] | null {
  const groups = [...Map.groupBy(items, (item) => item.key).values()]
  const best = groups.reduce<Keyed[] | null>((top, group) => (!top || group.length > top.length ? group : top), null)
  return best && best.length > 1 ? best : null
}

/** The chat to show under the clip: a readable trickle of messages (one every `every` seconds at most) and the reaction it repeated most. */
export function chatFeed(messages: readonly TimedMessage[], every = FEED_EVERY): ChatFeed {
  const items = keyed(messages)
  const top = mostRepeated(items)
  const topKey = top?.[0]?.key ?? null
  const lines = items
    .filter((item) => item.key !== topKey)
    .reduce<Keyed[]>((kept, item) => {
      const last = kept.at(-1)
      return last && (item.at - last.at < every || last.key === item.key) ? kept : [...kept, item]
    }, [])
    .map(({ at, text, user }) => ({ at, text, ...(user && { user }) }))
  const highlight = top ? { text: (top[0] as Keyed).text, steps: countSteps(top) } : null
  return { lines, highlight }
}

/** The chat speed is read over this trailing window, and sampled this often. */
const RATE_WINDOW = 2
const RATE_STEP = 0.5

/** Messages per second over the trailing window, from 0 to `duration`, one step each time the rounded value changes. */
export function chatRate(messages: readonly TimedMessage[], duration: number): CountStep[] {
  const times = messages.map((message) => message.at)
  const samples = Array.from({ length: Math.floor(duration / RATE_STEP) + 1 }, (_, i) => i * RATE_STEP)
  return samples.reduce<CountStep[]>((steps, at) => {
    const count = Math.round(times.filter((t) => t > at - RATE_WINDOW && t <= at).length / RATE_WINDOW)
    return steps.at(-1)?.count === count ? steps : [...steps, { at, count }]
  }, [])
}
