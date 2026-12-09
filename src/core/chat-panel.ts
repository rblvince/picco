import { dialogue, FRAME_H, FRAME_W, sanitizeAssText } from './ass.ts'
import type { CountStep, FeedLine } from './chat-scene.ts'
import { box, INK, textWidth, YELLOW, type Point } from './diretta.ts'
import { SAFE_ZONES } from './edl/safe-zones.ts'

/**
 * The chat panel (spec 2026-12-09, "la firma"): the live chat gets its own band under the picture, like the chat
 * column of a Twitch window. The real messages scroll up with their authors, a header counts the messages per
 * second, and the whole panel lights up yellow around the peak.
 */

export interface PanelBox {
  readonly y: number
  readonly height: number
}

/** The picture takes the frame down to here; the panel fills the band under it to the frame's edge. */
export const PICTURE_H = 1160
export const CHAT_PANEL: PanelBox = { y: PICTURE_H, height: FRAME_H - PICTURE_H }
/** Where the captions' bottom edge sits when the chat panel is under the picture: nothing of ours rises above it. */
export const CAPTION_FLOOR = PICTURE_H - 40

export interface PanelInput {
  readonly lines: readonly FeedLine[]
  readonly rate: readonly CountStep[]
  readonly peak: number | null
  readonly duration: number
}

const INSET = 48
/** Where the Bulbo mascot rests (output px): a column at the panel's right, clear of TikTok's buttons and bar. */
export const MASCOT_BOX = { x: 780, y: 1250, w: 144, h: 150 } as const
/** Text stops before the mascot's column (which is itself clear of TikTok's like and share buttons). */
/** Where the chat lines stop, to leave the Bulbo's column free. */
export const TEXT_RIGHT = MASCOT_BOX.x - 20
/** Text stops above TikTok's caption and username, which cover the bottom of the panel. */
const TEXT_BOTTOM = FRAME_H - SAFE_ZONES.bottom
const RULE_H = 6
const HEADER = { top: 22, h: 56, size: 46, dot: 20 }
const LINE = { top: 92, h: 60, size: 48 }
/** As many message rows as fit between the header and TikTok's bottom bar. */
const slotsOf = (panel: PanelBox): number => Math.max(1, Math.floor((Math.min(panel.y + panel.height, TEXT_BOTTOM) - panel.y - LINE.top) / LINE.h))
/** A message that nothing pushes out still leaves after this long. */
const LINE_SECONDS = 6
const SLIDE_MS = 140
const GLOW = { before: 0.5, after: 1.5, px: 6 }
/** Condensed bold letters average a bit over half an em. */
const CHAR_EM = 0.5
const RED = '303BFF'
const LIVE_LABEL = 'CHAT LIVE'

/** Twitch-like name colours (ASS BGR), picked by name so an author keeps one colour. */
const NAME_COLORS = ['5AC8FF', 'FF9E3D', '7DFF8A', 'FF6BD6', '3DDCFF', 'B98CFF', '4DA6FF', 'FFD24D'] as const

export function nameColor(user: string): string {
  const hash = [...user].reduce((sum, char) => (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973, 7)
  return NAME_COLORS[hash % NAME_COLORS.length] as string
}

const roomFor = (chars: number): number => Math.floor((TEXT_RIGHT - INSET) / (LINE.size * CHAR_EM)) - chars

/** "name  message", cut with an ellipsis to the width left of the buttons. */
export function lineText(line: FeedLine): string {
  const user = line.user ? sanitizeAssText(line.user, false) : ''
  const room = roomFor(user.length + 2)
  const text = sanitizeAssText(line.text, false)
  const body = text.length > room ? `${text.slice(0, Math.max(1, room - 1)).trimEnd()}…` : text
  return user ? `{\\c&H${nameColor(user)}&}${user}{\\c&HFFFFFF&}  ${body}` : body
}

const shape = (color: string, path: string, extra = ''): string => `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${color}&${extra}\\p1}${path}`

function backgroundLines(panel: PanelBox, duration: number): string[] {
  return [
    dialogue(20, 0, duration, 'DShape', shape(INK, box(0, panel.y, FRAME_W, panel.height), '\\alpha&H20&')),
    dialogue(21, 0, duration, 'DShape', shape(YELLOW, box(0, panel.y, FRAME_W, RULE_H))),
  ]
}

/** A disc drawn with four bezier quarters. */
function disc(cx: number, cy: number, r: number): string {
  const k = Math.round(r * 0.55)
  return `m ${cx} ${cy - r} b ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} b ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} b ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} b ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r}`
}

const headerMid = (panel: PanelBox): number => panel.y + HEADER.top + HEADER.h / 2
const labelX = INSET + HEADER.dot + 16
const rateX = labelX + Math.round(LIVE_LABEL.length * HEADER.size * CHAR_EM) + 24
/** A typical count is two digits: the «+1» pops out of the header just past it. */
const TYPICAL_RATE = '00 MSG/S'

/** The right end of the "N MSG/S" header text, where the mascot's «+1» rises from. */
export function rateAnchor(panel: PanelBox = CHAT_PANEL): Point {
  return { x: rateX + textWidth(TYPICAL_RATE, HEADER.size), y: headerMid(panel) }
}

function headerLines(panel: PanelBox, rate: readonly CountStep[], duration: number): string[] {
  const mid = headerMid(panel)
  const counts = rate.flatMap((step, k) => {
    const until = Math.min(duration, rate[k + 1]?.at ?? duration)
    if (until <= step.at || step.count <= 0) return []
    return [dialogue(22, step.at, until, 'DBold', `{\\an4\\pos(${rateX},${mid})\\c&H${YELLOW}&\\fs${HEADER.size}}${step.count} MSG/S`)]
  })
  return [
    dialogue(22, 0, duration, 'DShape', shape(RED, disc(INSET + HEADER.dot / 2, mid, HEADER.dot / 2))),
    dialogue(22, 0, duration, 'DBlack', `{\\an4\\pos(${labelX},${mid})\\fs${HEADER.size}}${LIVE_LABEL}`),
    ...counts,
  ]
}

/** Moments where the visible stack changes: arrivals and time-outs. */
function changes(lines: readonly FeedLine[], duration: number): number[] {
  const times = lines.flatMap((line) => [line.at, line.at + LINE_SECONDS]).filter((t) => t >= 0 && t < duration)
  return [...new Set([...times, duration])].sort((a, b) => a - b)
}

const visibleAt = (lines: readonly FeedLine[], time: number, slots: number): FeedLine[] =>
  lines.filter((line) => line.at <= time && time < line.at + LINE_SECONDS).slice(-slots)

/** Slot 0 is the newest line, at the bottom of the text area. */
const slotY = (panel: PanelBox, slot: number): number => panel.y + LINE.top + (slotsOf(panel) - 1 - slot) * LINE.h + LINE.h / 2

function messageLines(panel: PanelBox, lines: readonly FeedLine[], duration: number): string[] {
  const times = changes(lines, duration)
  const slots = slotsOf(panel)
  return times.slice(0, -1).flatMap((from, k) => {
    const to = times[k + 1] as number
    const shown = visibleAt(lines, from, slots)
    const before = k > 0 ? visibleAt(lines, times[k - 1] as number, slots) : []
    return shown.map((line, index) => {
      const y = slotY(panel, shown.length - 1 - index)
      const was = before.indexOf(line)
      const isNew = line.at === from
      const fromY = isNew ? y + LINE.h : was >= 0 ? slotY(panel, before.length - 1 - was) : y
      const fade = isNew ? '\\fad(120,0)' : ''
      const place = fromY === y ? `\\pos(${INSET},${y})` : `\\move(${INSET},${fromY},${INSET},${y},0,${SLIDE_MS})`
      return dialogue(23, from, to, 'DBold', `{\\an4${place}${fade}\\fs${LINE.size}\\bord3\\3c&H${INK}&}${lineText(line)}`)
    })
  })
}

/** A yellow frame around the panel's text area (the part TikTok leaves visible) while the chat explodes. */
function glowLines(panel: PanelBox, peak: number | null, duration: number): string[] {
  if (peak === null) return []
  const start = Math.max(0, peak - GLOW.before)
  const end = Math.min(duration, peak + GLOW.after)
  if (end <= start) return []
  const { px } = GLOW
  const height = Math.min(panel.height, TEXT_BOTTOM - panel.y)
  const edges = [
    box(0, panel.y, FRAME_W, px),
    box(0, panel.y + height - px, FRAME_W, px),
    box(0, panel.y, px, height),
    box(FRAME_W - px, panel.y, px, height),
  ].join(' ')
  return [dialogue(24, start, end, 'DShape', shape(YELLOW, edges, '\\fad(150,350)'))]
}

/** Every line of the chat panel for a clip of `duration` output seconds. */
export function panelLines(input: PanelInput, panel: PanelBox = CHAT_PANEL): string[] {
  const { duration } = input
  if (!(duration > 0)) return []
  return [
    ...backgroundLines(panel, duration),
    ...headerLines(panel, input.rate, duration),
    ...messageLines(panel, input.lines, duration),
    ...glowLines(panel, input.peak, duration),
  ]
}
