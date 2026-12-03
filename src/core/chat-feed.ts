import { dialogue, sanitizeAssText } from './ass.ts'
import type { ChatFeed, CountStep, FeedLine, Highlight } from './chat-scene.ts'
import { box, DEFAULT_GAME, INK, MARGIN, textWidth, YELLOW, type GameBox } from './diretta.ts'

/**
 * The live chat for the whole clip, in the column between the chat meter and the game: a trickle of real
 * messages sliding in from the bottom and, pinned under them in yellow, the reaction the chat repeated most.
 */

export interface Interval {
  readonly start: number
  readonly end: number
}

export interface FeedWindow {
  /** The feed shows between these output seconds (after the opening title, before the loop seam). */
  readonly start: number
  readonly end: number
  /** The peak owns the column for a while: stinger and chat cards. */
  readonly pause: Interval | null
  readonly game: GameBox | null
}

const ZONE_TOP = 342
/** Air kept between the column and the game picture. */
const GAME_GAP = 12
const LINE = { h: 64, size: 40, pad: 20, gap: 10 }
const STAR = { h: 84, size: 50, pad: 24 }
/** A message leaves after this long even if no newer one pushes it out. */
const LINE_SECONDS = 4
const MAX_LINES = 3
const SLIDE_MS = 150
const SLIDE_FROM_X = -40

interface Column {
  readonly starY: number
  readonly lineBottom: number
  readonly slots: number
}

function columnOf(game: GameBox | null, withStar: boolean): Column {
  const bottom = (game ?? DEFAULT_GAME).y - GAME_GAP
  const starY = bottom - STAR.h
  const lineBottom = withStar ? starY - LINE.gap : bottom
  const room = Math.floor((lineBottom - ZONE_TOP + LINE.gap) / (LINE.h + LINE.gap))
  return { starY, lineBottom, slots: Math.max(0, Math.min(MAX_LINES, room)) }
}

const slotY = (column: Column, slot: number): number => column.lineBottom - LINE.h - slot * (LINE.h + LINE.gap)

/** Where the feed may draw: the window minus the peak's stretch. */
function activeSpans(window: FeedWindow): Interval[] {
  const whole = { start: window.start, end: window.end }
  const parts = window.pause
    ? [{ start: whole.start, end: Math.min(whole.end, window.pause.start) }, { start: Math.max(whole.start, window.pause.end), end: whole.end }]
    : [whole]
  return parts.filter((part) => part.end > part.start)
}

const clip = (spans: readonly Interval[], from: number, to: number): Interval[] =>
  spans.map((span) => ({ start: Math.max(span.start, from), end: Math.min(span.end, to) })).filter((part) => part.end > part.start)

interface Motion {
  readonly x: number
  readonly y: number
  readonly fromY: number
  readonly isNew: boolean
}

function plate(interval: Interval, motion: Motion, w: number, h: number, look: string): string {
  const fromX = motion.isNew ? SLIDE_FROM_X : 0
  const fade = motion.isNew ? '\\fad(120,0)' : ''
  const move = `\\move(${motion.x + fromX},${motion.fromY},${motion.x},${motion.y},0,${SLIDE_MS})`
  return dialogue(23, interval.start, interval.end, 'DShape', `{\\an7${move}${fade}\\bord0\\shad0${look}\\p1}${box(0, 0, w, h)}`)
}

function words(interval: Interval, motion: Motion, h: number, pad: number, look: string, text: string): string {
  const fromX = motion.isNew ? SLIDE_FROM_X : 0
  const fade = motion.isNew ? '\\fad(120,0)' : ''
  const x = motion.x + pad
  const move = `\\move(${x + fromX},${motion.fromY + h / 2},${x},${motion.y + h / 2},0,${SLIDE_MS})`
  return dialogue(24, interval.start, interval.end, 'DBold', `{\\an4${move}${fade}${look}}${text}`)
}

function lineSet(text: string, interval: Interval, motion: Motion): string[] {
  const w = LINE.pad * 2 + textWidth(text, LINE.size)
  return [
    plate(interval, motion, w, LINE.h, `\\c&H${INK}&\\alpha&H50&`),
    words(interval, motion, LINE.h, LINE.pad, `\\fs${LINE.size}\\alpha&H18&`, text),
  ]
}

/** Moments where the stack of visible lines changes: arrivals and departures. */
function changes(lines: readonly FeedLine[]): number[] {
  return [...new Set(lines.flatMap((line) => [line.at, line.at + LINE_SECONDS]))].sort((a, b) => a - b)
}

function visibleAt(lines: readonly FeedLine[], time: number, slots: number): FeedLine[] {
  return lines.filter((line) => line.at <= time && time < line.at + LINE_SECONDS).slice(-slots)
}

function trickleLines(lines: readonly FeedLine[], column: Column, spans: readonly Interval[]): string[] {
  if (column.slots === 0) return []
  const times = changes(lines)
  return times.slice(0, -1).flatMap((from, k) => {
    const to = times[k + 1] as number
    const shown = visibleAt(lines, from, column.slots)
    const before = k > 0 ? visibleAt(lines, times[k - 1] as number, column.slots) : []
    return shown.flatMap((line, index) => {
      const slot = shown.length - 1 - index
      const was = before.indexOf(line)
      const fromSlot = was >= 0 ? before.length - 1 - was : slot
      const text = sanitizeAssText(line.text, false)
      return clip(spans, from, to).flatMap((interval) => {
        const fresh = interval.start === from
        const y = slotY(column, slot)
        return lineSet(text, interval, { x: MARGIN, y, fromY: fresh ? slotY(column, fromSlot) : y, isNew: fresh && line.at === from })
      })
    })
  })
}

function starSet(text: string, count: number, interval: Interval, motion: Motion): string[] {
  const tail = count > 1 ? `  {\\alpha&H60&}×${count}` : ''
  const w = STAR.pad * 2 + textWidth(text, STAR.size) + (count > 1 ? textWidth(` ×${count}`, STAR.size) + 16 : 0)
  return [
    plate(interval, motion, w, STAR.h, `\\c&H${YELLOW}&`),
    words(interval, motion, STAR.h, STAR.pad, `\\c&H${INK}&\\fs${STAR.size}`, `${text}${tail}`),
  ]
}

function starLines(highlight: Highlight, column: Column, spans: readonly Interval[], end: number): string[] {
  const text = sanitizeAssText(highlight.text, false)
  const first = highlight.steps[0]?.at
  return highlight.steps.flatMap((step: CountStep, k) => {
    const until = highlight.steps[k + 1]?.at ?? end
    return clip(spans, step.at, until).flatMap((interval) =>
      starSet(text, step.count, interval, { x: MARGIN, y: column.starY, fromY: column.starY, isNew: interval.start === first }),
    )
  })
}

/** Every line of the chat feed inside the window, never over the game. */
export function feedLines(feed: ChatFeed, window: FeedWindow): string[] {
  const spans = activeSpans(window)
  if (spans.length === 0) return []
  const column = columnOf(window.game, feed.highlight !== null)
  return [
    ...trickleLines(feed.lines, column, spans),
    ...(feed.highlight ? starLines(feed.highlight, column, spans, window.end) : []),
  ]
}
