import { dialogue, FRAME_H, FRAME_W, PICCO_YELLOW_BGR, sanitizeAssText } from './ass.ts'
import type { ChatCard } from './chat-scene.ts'
import { valueAt } from './edl/evaluate.ts'
import type { HookSlot, Layer } from './edl/types.ts'
import { SAFE_ZONES } from './edl/safe-zones.ts'

/**
 * «Diretta»: the Picco look drawn as ASS on top of the clip, like a live broadcast graphic. A station bug with
 * the stream clock, a chat meter, a lower-third with the hook, a stinger and a corner tag at the peak, corner
 * ticks on the game and the real chat sliding in as cards. Positions are output pixels on 1080x1920.
 */

export interface GameBox {
  /** Top-left corner and size, output pixels. */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface HeatStep {
  readonly at: number
  readonly level: number
  /** Chat messages per second, when known. */
  readonly rate?: number
}

export const YELLOW = PICCO_YELLOW_BGR
export const INK = '120C0D'
const PLATE = '1E1C24'
const WHITE = 'FFFFFF'
const RED = '303BFF'

/** Brand fonts, vendored in assets/fonts and handed to libass with fontsdir. */
export const DIRETTA_STYLES = [
  'Style: DBlack,Barlow Condensed Black,100,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,-1,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
  'Style: DBold,Barlow Condensed ExtraBold,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,-1,0,0,100,100,1,0,1,0,0,7,0,0,0,1',
  'Style: DShape,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
]

/** Condensed caps average about half an em: enough to size plates around the text. */
const EM_RATIO = 0.5
export const textWidth = (text: string, size: number): number => Math.round(text.length * size * EM_RATIO)

export const box = (x: number, y: number, w: number, h: number): string => `m ${x} ${y} l ${x + w} ${y} l ${x + w} ${y + h} l ${x} ${y + h}`
const draw = (color: string, path: string, extra = ''): string => `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${color}&${extra}\\p1}${path}`
const label = (x: number, y: number, color: string, size: number, text: string, extra = ''): string =>
  `{\\an4\\pos(${x},${y})\\c&H${color}&\\fs${size}${extra}}${text}`

export const MARGIN = 49

export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}

// ── Bug: the station mark, top left ────────────────────────────────────────────────────────────────────────
const BUG = { x: MARGIN, y: 182, w: 300, h: 91 }
const TAB = { x: BUG.x + BUG.w + 10, y: BUG.y + 20, h: 51 }
/** A mountain peak drawn as a filled path: the mark next to the word. */
const PEAK_MARK = (x: number, y: number): string =>
  `m ${x} ${y + 44} l ${x + 16} ${y + 16} l ${x + 26} ${y + 28} l ${x + 42} ${y} l ${x + 60} ${y + 44}`
const SHEEN_MS = 700

function tabLines(duration: number, clockStart: number | null): string[] {
  const width = clockStart === null ? 130 : 250
  const plate = dialogue(10, 0, duration, 'DShape', draw(INK, box(TAB.x, TAB.y, width, TAB.h)))
  const dot = dialogue(11, 0, duration, 'DShape', draw(RED, box(TAB.x + 18, TAB.y + 19, 13, 13), '\\t(0,500,\\alpha&H60&)'))
  const at = (start: number, end: number, text: string): string =>
    dialogue(11, start, end, 'DBold', label(TAB.x + 42, TAB.y + TAB.h / 2, WHITE, 36, text))
  if (clockStart === null) return [plate, dot, at(0, duration, 'LIVE')]
  const ticks = Array.from({ length: Math.ceil(duration) }, (_, second) => second)
  return [plate, dot, ...ticks.map((second) => at(second, Math.min(duration, second + 1), `LIVE  ${formatClock(clockStart + second)}`))]
}

/** The yellow PICCO plate with the peak mark and a sheen, then the LIVE tab with the stream clock. */
export function bugLines(duration: number, clockStart: number | null): string[] {
  const sheenPath = `m 24 0 l 54 0 l 30 ${BUG.h} l 0 ${BUG.h}`
  const sheen = `{\\an7\\move(${BUG.x - 60},${BUG.y},${BUG.x + BUG.w},${BUG.y},0,${SHEEN_MS})\\clip(${BUG.x},${BUG.y},${BUG.x + BUG.w},${BUG.y + BUG.h})\\bord0\\shad0\\c&H${WHITE}&\\alpha&H80&\\p1}${sheenPath}`
  return [
    dialogue(10, 0, duration, 'DShape', draw(YELLOW, box(BUG.x, BUG.y, BUG.w, BUG.h))),
    dialogue(11, 0, duration, 'DShape', draw(INK, PEAK_MARK(BUG.x + 22, BUG.y + 24))),
    dialogue(11, 0, duration, 'DBlack', label(BUG.x + 96, BUG.y + BUG.h / 2, INK, 72, 'PICCO')),
    dialogue(12, 0, Math.min(duration, SHEEN_MS / 1000), 'DShape', sheen),
    ...tabLines(duration, clockStart),
  ]
}

// ── Chat meter, under the bug ──────────────────────────────────────────────────────────────────────────────
const METER = { x: MARGIN, y: 296, segX: MARGIN + 86, segW: 20, gap: 6, h: 26, count: 16 }
const METER_TEXT_X = METER.segX + METER.count * (METER.segW + METER.gap) + 12
const BURST_WINDOW = 10

const segments = (lit: number): string =>
  Array.from({ length: lit }, (_, i) => box(METER.segX + i * (METER.segW + METER.gap), METER.y, METER.segW, METER.h)).join(' ')

/** Messages written in the BURST_WINDOW seconds after the peak, and how long that window is in the clip. */
function burstOf(heat: readonly HeatStep[], duration: number, peak: number): { total: number; seconds: number } {
  const end = Math.min(duration, peak + BURST_WINDOW)
  const total = heat.reduce((sum, step, i) => {
    const from = Math.max(step.at, peak)
    const to = Math.min(heat[i + 1]?.at ?? duration, end)
    return to > from ? sum + (step.rate ?? 0) * (to - from) : sum
  }, 0)
  return { total: Math.round(total), seconds: Math.round(end - peak) }
}

function counterLines(heat: readonly HeatStep[], duration: number, peak: number | null): string[] {
  const y = METER.y + METER.h / 2
  const stop = peak ?? duration
  const rates = heat.flatMap((step, i) => {
    const end = Math.min(heat[i + 1]?.at ?? duration, stop)
    if (step.rate === undefined || end <= step.at) return []
    return [dialogue(11, step.at, end, 'DBold', label(METER_TEXT_X, y, WHITE, 32, `${Math.round(step.rate)} MSG/S`))]
  })
  if (peak === null) return rates
  const burst = burstOf(heat, duration, peak)
  if (burst.total === 0) return rates
  const text = `+${burst.total} MSG IN ${burst.seconds} S`
  return [...rates, dialogue(11, peak, duration, 'DBold', label(METER_TEXT_X, y, YELLOW, 32, text, '\\fscx120\\fscy120\\t(0,200,\\fscx100\\fscy100)'))]
}

/** CHAT label, 16 segments lit with the chat heat and a live messages-per-second counter. */
export function meterLines(heat: readonly HeatStep[], duration: number, peak: number | null): string[] {
  if (heat.length === 0) return []
  const track = dialogue(10, 0, duration, 'DShape', draw(INK, segments(METER.count), '\\alpha&H50&'))
  const name = dialogue(11, 0, duration, 'DBold', label(METER.x, METER.y + METER.h / 2, YELLOW, 32, 'CHAT'))
  const lit = heat.flatMap((step, i) => {
    const count = Math.round(Math.min(1, Math.max(0, step.level)) * METER.count)
    const end = heat[i + 1]?.at ?? duration
    return count === 0 || end <= step.at ? [] : [dialogue(11, step.at, end, 'DShape', draw(YELLOW, segments(count)))]
  })
  return [track, name, ...lit, ...counterLines(heat, duration, peak)]
}

// ── Lower-third: kicker and hook on a plate, wiped in and out ──────────────────────────────────────────────
const TITLE = { x: MARGIN, y: 442, size: 101, padLeft: 80, padRight: 69, padY: 20, bar: 30, kickerGap: 48 }
const TITLE_MAX_W = FRAME_W - 2 * MARGIN
export const TITLE_SECONDS = 2.5
const WIPE_MS = 280
export const LOOP_SECONDS = 0.35
/** Below this size one line gets hard to read: the hook goes on two lines instead. */
const MIN_ONE_LINE_SIZE = 80

interface TitleLayout {
  readonly lines: readonly string[]
  readonly size: number
  readonly w: number
  readonly h: number
}

function splitHook(text: string): string[] {
  const words = text.split(' ')
  const half = text.length / 2
  const cut = words.reduce((best, _, i) => {
    const left = words.slice(0, i + 1).join(' ').length
    return Math.abs(left - half) < Math.abs(words.slice(0, best + 1).join(' ').length - half) ? i : best
  }, 0)
  return [words.slice(0, cut + 1).join(' '), words.slice(cut + 1).join(' ')].filter((line) => line.length > 0)
}

function titleLayout(text: string): TitleLayout {
  const room = TITLE_MAX_W - TITLE.padLeft - TITLE.padRight
  const fit = (lines: readonly string[]): number => Math.min(TITLE.size, Math.floor(room / (Math.max(...lines.map((l) => l.length)) * EM_RATIO)))
  const single = fit([text])
  const lines = single >= MIN_ONE_LINE_SIZE ? [text] : splitHook(text)
  const size = fit(lines)
  const w = TITLE.padLeft + Math.max(...lines.map((line) => textWidth(line, size))) + TITLE.padRight
  return { lines, size, w, h: Math.round(lines.length * size * 1.05 + 2 * TITLE.padY) }
}

const clipRect = (x1: number, y1: number, x2: number, y2: number): string => `\\clip(${x1},${y1},${x2},${y2})`

/** Opens left to right in WIPE_MS; when outMs is given, closes towards the right from there. */
function curtain(x: number, y: number, w: number, h: number, outMs: number | null): string {
  const open = `${clipRect(x, y, x, y + h)}\\t(0,${WIPE_MS},${clipRect(x, y, x + w, y + h)})`
  return outMs === null ? open : `${open}\\t(${outMs},${outMs + WIPE_MS},${clipRect(x + w, y, x + w, y + h)})`
}

function titleOrigin(layout: TitleLayout, slot: HookSlot | undefined): { x: number; y: number } {
  if (!slot) return { x: TITLE.x, y: TITLE.y }
  const x = Math.round(Math.min(Math.max(MARGIN, slot.x - layout.w / 2), FRAME_W - MARGIN - layout.w))
  // Never above the default spot: higher up the plate would cover the bug and the chat meter.
  return { x, y: Math.round(Math.max(TITLE.y, slot.y - layout.h / 2)) }
}

function titleSet(text: string, slot: HookSlot | undefined, start: number, end: number, closes: boolean): string[] {
  const layout = titleLayout(text)
  const { x, y } = titleOrigin(layout, slot)
  const outMs = closes ? Math.max(WIPE_MS, Math.round((end - start) * 1000) - WIPE_MS) : null
  const reveal = curtain(x, y - TITLE.kickerGap, layout.w, layout.h + TITLE.kickerGap, outMs)
  const plate = `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${INK}&\\3c&H${PLATE}&${reveal}\\p1}${box(x, y, layout.w, layout.h)}`
  const body = layout.lines.join('\\N')
  return [
    dialogue(20, start, end, 'DShape', plate),
    dialogue(21, start, end, 'DShape', `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${YELLOW}&${reveal}\\p1}${box(x, y, TITLE.bar, layout.h)}`),
    dialogue(21, start, end, 'DBold', `{\\an1\\pos(${x + MARGIN},${y - 8})\\c&H${YELLOW}&\\fs39${reveal}}DALLA LIVE`),
    dialogue(21, start, end, 'DBlack', `{\\an4\\pos(${x + TITLE.padLeft},${y + layout.h / 2})\\q2\\fs${layout.size}${reveal}}${body}`),
  ]
}

/** The hook as a lower-third for the first seconds, and again over the loop seam when the clip loops. */
export function titleLines(hook: string, slot: HookSlot | undefined, duration: number, loop: boolean): string[] {
  const text = sanitizeAssText(hook)
  if (text.length === 0) return []
  const opening = titleSet(text, slot, 0, Math.min(TITLE_SECONDS, duration), true)
  const seam = duration - LOOP_SECONDS
  return loop && seam > TITLE_SECONDS ? [...opening, ...titleSet(text, slot, seam, duration, false)] : opening
}

// ── Peak: the stamp ────────────────────────────────────────────────────────────────────────────────────────
export const DEFAULT_GAME: GameBox = { x: 0, y: 653, width: FRAME_W, height: 607 }

export interface Point {
  readonly x: number
  readonly y: number
}

/** The reaction the chat repeated most, and how many times it had by the peak. */
export interface PeakReaction {
  readonly text: string
  readonly count: number
}

/** The stamp slams in from STAMP.from% in STAMP.slamMs, holds, then flies into the badge by STAMP.holdMs + flyMs. */
const STAMP = { size: 150, from: 165, tilt: -4, slamMs: 140, holdMs: 1200, flyMs: 220, padX: 44, padY: 18 }
const REACTION = { size: 66, gap: 34, delayMs: 160, popMs: 120 }
const BADGE = { size: 46, dot: 9, scale: 31, pulseMs: 500, maxPulses: 80 }
/** Where the corner badge sits: its left edge is 40 px left of x, y is its middle. */
export const BADGE_AT: Point = { x: MARGIN + 40, y: SAFE_ZONES.top + 34 }

const ms = (seconds: number): number => Math.round(seconds * 1000)

function stampLines(peak: number, end: number, at: Point): string[] {
  const { size, from, tilt, slamMs, holdMs, flyMs } = STAMP
  const w = textWidth('IL PICCO', size) + STAMP.padX * 2
  const h = size + STAMP.padY * 2
  const scale = BADGE.scale
  const slam = `\\fscx${from}\\fscy${from}\\t(0,${slamMs},\\fscx100\\fscy100)`
  const fly = `\\move(${at.x},${at.y},${BADGE_AT.x + Math.round((w * scale) / 200)},${BADGE_AT.y},${holdMs},${holdMs + flyMs})`
  const shrink = `\\t(${holdMs},${holdMs + flyMs},\\fscx${scale}\\fscy${scale}\\frz0)`
  const common = `\\an5${fly}\\frz${tilt}\\bord0\\shad0${slam}${shrink}`
  return [
    dialogue(25, peak, end, 'DShape', `{${common}\\c&H${YELLOW}&\\3c&H${INK}&\\bord8\\p1}${box(0, 0, w, h)}`),
    dialogue(26, peak, end, 'DBlack', `{${common}\\c&H${INK}&\\fs${size}}IL PICCO`),
  ]
}

function reactionLines(peak: number, end: number, at: Point, reaction: PeakReaction | null): string[] {
  const text = reaction ? sanitizeAssText(reaction.text).trim() : ''
  if (!reaction || text.length === 0 || reaction.count < 2) return []
  const start = peak + REACTION.delayMs / 1000
  if (start >= end) return []
  const y = at.y + STAMP.size / 2 + STAMP.padY + REACTION.gap + REACTION.size / 2
  const pop = `\\fscx130\\fscy130\\t(0,${REACTION.popMs},\\fscx100\\fscy100)\\fad(60,180)`
  return [
    dialogue(26, start, end, 'DBlack', `{\\an5\\pos(${at.x},${y})\\frz${STAMP.tilt}\\c&HFFFFFF&\\3c&H${INK}&\\bord7\\shad0\\fs${REACTION.size}${pop}}«${text}» ×${reaction.count}`),
  ]
}

function badgeLines(start: number, duration: number): string[] {
  if (start >= duration) return []
  const pulses = Math.min(BADGE.maxPulses, Math.ceil(ms(duration - start) / BADGE.pulseMs))
  const pulse = Array.from({ length: pulses }, (_, i) => {
    const t0 = i * BADGE.pulseMs
    const alpha = i % 2 === 0 ? '&HC0&' : '&H00&'
    return `\\t(${t0},${t0 + BADGE.pulseMs},\\alpha${alpha})`
  }).join('')
  const w = textWidth('IL PICCO', BADGE.size) + 2 * 18 + BADGE.dot * 2 + 12
  const h = BADGE.size + 16
  const left = BADGE_AT.x - 40
  const top = BADGE_AT.y - h / 2
  const dotX = left + 18 + BADGE.dot
  const k = Math.round(BADGE.dot * 0.55)
  const r = BADGE.dot
  const cy = BADGE_AT.y
  const disc = `m ${dotX} ${cy - r} b ${dotX + k} ${cy - r} ${dotX + r} ${cy - k} ${dotX + r} ${cy} b ${dotX + r} ${cy + k} ${dotX + k} ${cy + r} ${dotX} ${cy + r} b ${dotX - k} ${cy + r} ${dotX - r} ${cy + k} ${dotX - r} ${cy} b ${dotX - r} ${cy - k} ${dotX - k} ${cy - r} ${dotX} ${cy - r}`
  return [
    dialogue(25, start, duration, 'DShape', `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${YELLOW}&\\fad(120,0)\\p1}${box(left, top, w, h)}`),
    dialogue(26, start, duration, 'DShape', `{\\an7\\pos(0,0)\\bord0\\shad0\\c&H${RED}&${pulse}\\p1}${disc}`),
    dialogue(26, start, duration, 'DBlack', `{\\an4\\pos(${dotX + r + 12},${cy})\\c&H${INK}&\\fs${BADGE.size}\\fad(120,0)}IL PICCO`),
  ]
}

/**
 * The peak as an event: IL PICCO slams in at `at` (the middle of the picture), the chat's loudest reaction pops
 * under it, then the stamp flies into a corner badge with a pulsing live dot that stays to the end.
 */
/** When the stamp, having held and flown, lands in the corner badge. */
export function badgeLanding(peak: number): number {
  return peak + (STAMP.holdMs + STAMP.flyMs) / 1000
}

export function peakLines(peak: number, duration: number, at: Point, reaction: PeakReaction | null, options: { readonly badge: boolean } = { badge: true }): string[] {
  if (peak >= duration) return []
  const landed = badgeLanding(peak)
  const stampEnd = Math.min(duration, landed)
  return [
    ...stampLines(peak, stampEnd, at),
    ...reactionLines(peak, Math.min(duration, peak + STAMP.holdMs / 1000), at, reaction),
    ...(options.badge ? badgeLines(landed, duration) : []),
  ]
}

// ── Game window: corner ticks and an underline ─────────────────────────────────────────────────────────────
const TICK = { len: 54, w: 10, inset: 22 }
const UNDERLINE_H = 6

export function gameFrameLines(game: GameBox, duration: number): string[] {
  const { len, w, inset } = TICK
  const left = game.x + inset
  const top = game.y + inset
  const right = game.x + game.width - inset
  const bottom = game.y + game.height - inset
  const topLeft = `m ${left} ${top} l ${left + len} ${top} l ${left + len} ${top + w} l ${left + w} ${top + w} l ${left + w} ${top + len} l ${left} ${top + len}`
  const bottomRight = `m ${right} ${bottom} l ${right - len} ${bottom} l ${right - len} ${bottom - w} l ${right - w} ${bottom - w} l ${right - w} ${bottom - len} l ${right} ${bottom - len}`
  return [
    dialogue(9, 0, duration, 'DShape', draw(YELLOW, topLeft)),
    dialogue(9, 0, duration, 'DShape', draw(YELLOW, bottomRight)),
    dialogue(9, 0, duration, 'DShape', draw(YELLOW, box(game.x, game.y + game.height, game.width, UNDERLINE_H))),
  ]
}

/** The game picture: the largest main-track video layer, or null when it fills the frame (nothing to mark). */
export function gameBoxOf(layers: readonly Layer[]): GameBox | null {
  const boxes = layers.flatMap((layer) => {
    if (layer.kind !== 'video' || layer.track !== 'V1') return []
    const scale = valueAt(layer.transform.scale, 0)
    const width = Math.round(layer.box.width * scale)
    const height = Math.round(layer.box.height * scale)
    const x = Math.round(valueAt(layer.transform.x, 0) - width / 2)
    const y = Math.round(valueAt(layer.transform.y, 0) - height / 2)
    return [{ x, y, width, height }]
  })
  const game = boxes.reduce<GameBox | null>((best, b) => (!best || b.width * b.height > best.width * best.height ? b : best), null)
  if (!game || game.height >= FRAME_H * 0.9) return null
  return game
}

// ── Chat cards after the peak ──────────────────────────────────────────────────────────────────────────────
const CARDS = { x: MARGIN, y: 342, h: 80, gap: 12, size: 46, pad: 24 }
const CARDS_LEAD = 0.45
const CARD_EVERY = 0.28
const CARDS_SECONDS = 2.8
const SLIDE_MS = 150

/** Three cards at most, fewer when the game window starts higher: the stack never covers the picture. */
function visibleCards(game: GameBox | null): number {
  const room = game ? Math.floor((game.y - CARDS.y - CARDS.gap) / (CARDS.h + CARDS.gap)) : 3
  return Math.max(1, Math.min(3, room))
}

function cardSet(card: ChatCard, slot: number, from: number, isNew: boolean, start: number, end: number, last: boolean): string[] {
  const text = sanitizeAssText(card.text, false)
  const count = card.count > 1 ? `  {\\c&H${YELLOW}&}×${card.count}` : ''
  const width = CARDS.pad * 2 + textWidth(text, CARDS.size) + (card.count > 1 ? textWidth(` ×${card.count}`, CARDS.size) + 16 : 0)
  const y = CARDS.y + slot * (CARDS.h + CARDS.gap)
  const fromY = CARDS.y + from * (CARDS.h + CARDS.gap)
  const fromX = isNew ? -40 : 0
  const fade = `${isNew ? '\\fad(120,0)' : ''}${last ? '\\fad(0,150)' : ''}`
  const move = (x: number, yy: number): string => `\\move(${x + fromX},${yy - y + fromY},${x},${yy},0,${SLIDE_MS})`
  return [
    dialogue(25, start, end, 'DShape', `{\\an7${move(CARDS.x, y)}${fade}\\bord0\\shad0\\c&H${INK}&\\alpha&H20&\\p1}${box(0, 0, width, CARDS.h)}`),
    dialogue(26, start, end, 'DBold', `{\\an4${move(CARDS.x + CARDS.pad, y + CARDS.h / 2)}${fade}\\fs${CARDS.size}}${text}${count}`),
  ]
}

/** One card every CARD_EVERY seconds from just after the peak, newest at the bottom, a few at once. */
export function cardLines(cards: readonly ChatCard[], peak: number, duration: number, game: GameBox | null = null): string[] {
  const end = Math.min(duration, peak + CARDS_SECONDS)
  const visible = visibleCards(game)
  const entries = cards.map((_, k) => peak + CARDS_LEAD + k * CARD_EVERY).filter((at) => at < end)
  return entries.flatMap((at, k) => {
    const until = entries[k + 1] ?? end
    const first = Math.max(0, k - visible + 1)
    const shifted = k >= visible
    return cards.slice(first, k + 1).flatMap((card, slot) => {
      const isNew = first + slot === k
      return cardSet(card, slot, shifted && !isNew ? slot + 1 : slot, isNew, at, until, until === end)
    })
  })
}

/** The feed steps aside this long before the peak, so the moment lands on a clear frame. */
const PEAK_LEAD = 0.55

/** From just before the peak to the last card: the stretch the peak owns above the game. */
export function peakWindow(peak: number, duration: number): { readonly start: number; readonly end: number } {
  return { start: Math.max(0, peak - PEAK_LEAD), end: Math.min(duration, peak + CARDS_SECONDS) }
}
