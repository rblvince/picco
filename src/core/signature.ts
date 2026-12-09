import { FRAME_H, FRAME_W, sanitizeAssText } from './ass.ts'
import { feedLines, type FeedWindow } from './chat-feed.ts'
import { PICTURE_H, panelLines } from './chat-panel.ts'
import type { ChatCard, ChatFeed, CountStep, FeedLine } from './chat-scene.ts'
import {
  bugLines,
  cardLines,
  DIRETTA_STYLES,
  gameFrameLines,
  LOOP_SECONDS,
  meterLines,
  peakLines,
  peakWindow,
  titleLines,
  TITLE_SECONDS,
  type GameBox,
  type PeakReaction,
  type Point,
} from './diretta.ts'
import { spanOffsets, type Span } from './cuts.ts'
import type { HookSlot } from './edl/types.ts'
import type { Bucket } from './types.ts'

/**
 * The Picco signature: what makes a clip recognisable as Picco's on TikTok, drawn as ASS on top of the
 * karaoke in the «Diretta» look (see diretta.ts).
 */

export interface HeatLevel {
  /** Seconds from the start of the clip. */
  readonly at: number
  /** Chat activity against the busiest moment of the run, 0..1. */
  readonly level: number
  /** Chat messages per second in that stretch. */
  readonly rate?: number
}

export interface Signature {
  /** Opening title, already short and upper case; null to skip it. */
  readonly hook: string | null
  /** Seconds from the start of the clip where the chat exploded; null when outside the clip. */
  readonly peakSeconds: number | null
  readonly heat: readonly HeatLevel[]
  /** Where the editor placed the hook (centre, output pixels) and its look; absent keeps the default top slot. */
  readonly hookSlot?: HookSlot
  /** The game picture, marked with corner ticks; absent or null when it fills the frame. */
  readonly game?: GameBox | null
  /** Chat cards shown after the peak. */
  readonly chat?: readonly ChatCard[]
  /** The live chat for the whole clip, with its most repeated reaction pinned. */
  readonly feed?: ChatFeed
  /** Stream time (VOD seconds) at the first frame, for the LIVE clock; absent hides the clock. */
  readonly clockStart?: number | null
  /** The clip loops: the hook comes back over the seam. */
  readonly loop?: boolean
  /** Only the hook and the peak, for presets that draw their own chrome. */
  readonly minimal?: boolean
  /** Output seconds where a cold open hands over to the top of the clip; absent or null without one. */
  readonly seamSeconds?: number | null
  /** The chat panel under the picture: the messages with their authors and the chat speed; absent hides it. */
  readonly panel?: { readonly lines: readonly FeedLine[]; readonly rate: readonly CountStep[] } | null
  /** The reaction pinned under the peak stamp. */
  readonly reaction?: PeakReaction | null
  /** The Bulbo is on screen: its pixel logo takes the corner badge's place. */
  readonly mascot?: boolean
}

/** Styles the signature needs, added to the karaoke script. */
export const SIGNATURE_STYLES = DIRETTA_STYLES

const HOOK_MAX_CHARS = 32
const HASHTAG_OR_MENTION = /[#@]\S+/g
const LINK = /\S+\.(?:tv|com|it|net|org|gg|ly)\S*/gi
/** The brand font has no emoji: anything but letters, digits and plain punctuation would render as boxes. */
const NOT_PLAIN = /[^\p{L}\p{N}\s()!?.,'’:-]/gu

/** A short opening title from the first line of the TikTok caption, or null when nothing readable is left. */
export function hookText(caption: string | null): string | null {
  const firstLine = caption?.split('\n')[0] ?? ''
  const plain = sanitizeAssText(firstLine.replace(HASHTAG_OR_MENTION, '').replace(LINK, ''))
    .replace(NOT_PLAIN, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length === 0) return null
  if (plain.length <= HOOK_MAX_CHARS) return plain
  const cut = plain.slice(0, HOOK_MAX_CHARS + 1)
  const atWord = cut.lastIndexOf(' ') > 0 ? cut.slice(0, cut.lastIndexOf(' ')) : cut.slice(0, HOOK_MAX_CHARS)
  return atWord.replace(/[\s,:'’-]+$/, '')
}

/** Chat activity over the clip [start, start + duration] (VOD seconds), one level per bucket it overlaps. */
export function heatLevels(buckets: readonly Pick<Bucket, 'start' | 'messages'>[], bucketSeconds: number, start: number, duration: number): HeatLevel[] {
  const busiest = Math.max(0, ...buckets.map((bucket) => bucket.messages))
  if (busiest === 0) return []
  const end = start + duration
  return buckets
    .filter((bucket) => bucket.start + bucketSeconds > start && bucket.start < end)
    .map((bucket) => ({ at: Math.max(0, bucket.start - start), level: bucket.messages / busiest, rate: bucket.messages / bucketSeconds }))
}

/** The feed waits for the opening title, leaves the loop seam to it and steps aside for the peak. */
function feedWindow(signature: Signature, duration: number, peak: number | null): FeedWindow {
  const titled = signature.hook !== null
  const seam = duration - LOOP_SECONDS
  return {
    start: titled ? Math.min(TITLE_SECONDS, duration) : 0,
    end: titled && signature.loop && seam > TITLE_SECONDS ? seam : duration,
    pause: peak !== null ? peakWindow(peak, duration) : null,
    game: signature.game ?? null,
  }
}

/** Where the peak stamp lands: the middle of the game, of the picture over the chat panel, or of the frame. */
/** Where IL PICCO slams in: the middle of the game window, or high in the picture. */
export function stampCentre(game: GameBox | null, withPanel: boolean): Point {
  if (game) return { x: Math.round(game.x + game.width / 2), y: Math.round(game.y + game.height / 2) }
  return { x: FRAME_W / 2, y: Math.round((withPanel ? PICTURE_H : FRAME_H) * STAMP_HEIGHT) }
}
const STAMP_HEIGHT = 0.42

/** Every Diretta line for a clip of the given length; a minimal signature keeps only the hook and the peak. */
export function signatureLines(signature: Signature, duration: number): string[] {
  const peak = signature.peakSeconds !== null && signature.peakSeconds >= 0 && signature.peakSeconds < duration ? signature.peakSeconds : null
  const full = !signature.minimal
  const game = signature.game ?? null
  return [
    ...(full ? bugLines(duration, signature.clockStart ?? null) : []),
    ...(full ? meterLines(signature.heat, duration, peak) : []),
    ...(full && game ? gameFrameLines(game, duration) : []),
    ...(signature.hook ? titleLines(signature.hook, signature.hookSlot, duration, signature.loop ?? false) : []),
    ...(signature.panel ? panelLines({ ...signature.panel, peak, duration }) : []),
    ...(peak !== null ? peakLines(peak, duration, stampCentre(game, Boolean(signature.panel)), signature.reaction ?? null, { badge: !signature.mascot }) : []),
    ...(full && signature.feed ? feedLines(signature.feed, feedWindow(signature, duration, peak)) : []),
    ...(full && peak !== null && signature.chat ? cardLines(signature.chat, peak, duration, game) : []),
  ]
}

/** Words said right around the chat peak, or shouted, pop bigger than the rest. */
const STRONG_BEFORE = 0.5
const STRONG_AFTER = 1.5
export function isStrongWord(word: { readonly text: string; readonly start: number }, peak: number | null): boolean {
  if (word.text.endsWith('!')) return true
  return peak !== null && word.start >= peak - STRONG_BEFORE && word.start <= peak + STRONG_AFTER
}

/** Chat heat of each kept span, laid end to end on the edited clip. */
export function heatInSpans(buckets: readonly Pick<Bucket, 'start' | 'messages'>[], bucketSeconds: number, spans: readonly Span[]): HeatLevel[] {
  const offsets = spanOffsets(spans)
  return spans.flatMap((span, index) =>
    heatLevels(buckets, bucketSeconds, span.start, span.end - span.start).map((heat) => ({ ...heat, at: heat.at + (offsets[index] as number) })),
  )
}
