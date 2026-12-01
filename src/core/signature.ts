import { dialogue, FRAME_H, FRAME_W, PICCO_YELLOW_BGR, rect, sanitizeAssText } from './ass.ts'
import { spanOffsets, type Span } from './cuts.ts'
import type { HookSlot } from './edl/types.ts'
import type { Bucket } from './types.ts'

/**
 * The Picco signature: what makes a clip recognisable as Picco's on TikTok, drawn as ASS on top of the
 * karaoke. A yellow frame and tag, an opening hook, a flash at the chat peak and a chat heat meter.
 */

export interface HeatLevel {
  /** Seconds from the start of the clip. */
  readonly at: number
  /** Chat activity against the busiest moment of the run, 0..1. */
  readonly level: number
}

export interface Signature {
  /** Opening title, already short and upper case; null to skip it. */
  readonly hook: string | null
  /** Seconds from the start of the clip where the chat exploded; null when outside the clip. */
  readonly peakSeconds: number | null
  readonly heat: readonly HeatLevel[]
  /** Where the editor placed the hook (centre, output pixels) and its look; absent keeps the default top slot. */
  readonly hookSlot?: HookSlot
}

const HOOK_MAX_CHARS = 32
const HASHTAG_OR_MENTION = /[#@]\S+/g
const LINK = /\S+\.(?:tv|com|it|net|org|gg|ly)\S*/gi
/** Arial Black has no emoji: anything but letters, digits and plain punctuation would render as boxes. */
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
    .map((bucket) => ({ at: Math.max(0, bucket.start - start), level: bucket.messages / busiest }))
}

const YELLOW = `&H${PICCO_YELLOW_BGR}&`
const BORDER = 10
const HOOK_SECONDS = 2.5
const HOOK_FADE_MS = 200
const FLASH_SECONDS = 0.25
const FLASH_MS = Math.round(FLASH_SECONDS * 1000)
/** The meter sits on the left: the right edge is covered by the TikTok like/comment/share column. */
const METER = { x: 40, top: 640, width: 26, height: 460 }
const METER_EASE_MS = 300
const METER_BOTTOM = METER.top + METER.height

/** Styles the signature needs, added to the karaoke script. */
export const SIGNATURE_STYLES = [
  `Style: Frame,Arial,20,&H00${PICCO_YELLOW_BGR},&H00${PICCO_YELLOW_BGR},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
  `Style: Tag,Arial Black,40,&H00000000,&H00000000,&H00${PICCO_YELLOW_BGR},&H00${PICCO_YELLOW_BGR},-1,0,0,0,100,100,2,0,3,14,0,7,64,0,220,1`,
  'Style: Hook,Arial Black,60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H30000000,-1,0,0,0,100,100,0,0,3,18,0,8,90,90,330,1',
  'Style: Flash,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
  `Style: Meter,Arial,20,&H00${PICCO_YELLOW_BGR},&H00${PICCO_YELLOW_BGR},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
]

const shape = (x: number, y: number, width: number, height: number, extra = ''): string =>
  `{\\an7\\pos(${x},${y})\\bord0\\shad0${extra}\\p1}${rect(width, height)}`

function frameLines(duration: number): string[] {
  const edges: Array<[number, number, number, number]> = [
    [0, 0, FRAME_W, BORDER],
    [0, FRAME_H - BORDER, FRAME_W, BORDER],
    [0, 0, BORDER, FRAME_H],
    [FRAME_W - BORDER, 0, BORDER, FRAME_H],
  ]
  return [
    ...edges.map(([x, y, w, h]) => dialogue(5, 0, duration, 'Frame', shape(x, y, w, h))),
    dialogue(5, 0, duration, 'Tag', 'PICCO'),
  ]
}

const SLOT_STYLES = { hook: 'Hook', label: 'Tag' } as const

function hookLine(hook: string, slot: HookSlot | undefined): string {
  const place = slot ? `\\an5\\pos(${Math.round(slot.x)},${Math.round(slot.y)})` : ''
  return dialogue(3, 0, HOOK_SECONDS, SLOT_STYLES[slot?.style ?? 'hook'], `{${place}\\fad(0,${HOOK_FADE_MS})}${sanitizeAssText(hook)}`)
}

const flashLine = (peak: number): string =>
  dialogue(4, peak, peak + FLASH_SECONDS, 'Flash', shape(0, 0, FRAME_W, FRAME_H, `\\alpha&H40&\\t(0,${FLASH_MS},\\alpha&HFF&)`))

const meterClip = (level: number): string => {
  const top = Math.round(METER_BOTTOM - Math.min(1, Math.max(0, level)) * METER.height)
  return `\\clip(${METER.x},${top},${METER.x + METER.width},${METER_BOTTOM})`
}

function meterLines(heat: readonly HeatLevel[], duration: number): string[] {
  if (heat.length === 0) return []
  const track = dialogue(2, 0, duration, 'Meter', shape(METER.x, METER.top, METER.width, METER.height, '\\c&H000000&\\alpha&H60&'))
  const fills = heat.map((step, index) => {
    const end = heat[index + 1]?.at ?? duration
    const from = meterClip(heat[index - 1]?.level ?? 0)
    const ease = `${from}\\t(0,${METER_EASE_MS},${meterClip(step.level)})`
    return dialogue(2, step.at, end, 'Meter', shape(METER.x, METER.top, METER.width, METER.height, `\\c${YELLOW}${ease}`))
  })
  return [track, ...fills]
}

/** Every signature line for a clip of the given length. */
export function signatureLines(signature: Signature, duration: number): string[] {
  const peak = signature.peakSeconds
  return [
    ...frameLines(duration),
    ...(signature.hook ? [hookLine(signature.hook, signature.hookSlot)] : []),
    ...(peak !== null && peak >= 0 && peak < duration ? [flashLine(peak)] : []),
    ...meterLines(signature.heat, duration),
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
