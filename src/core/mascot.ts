import { FRAME_H, FRAME_W } from './ass.ts'
import { CAPTION_FLOOR, MASCOT_BOX, rateAnchor, TEXT_RIGHT } from './chat-panel.ts'
import type { CountStep } from './chat-scene.ts'
import { badgeLanding, type Point } from './diretta.ts'
import { SAFE_ZONES } from './edl/safe-zones.ts'
import { type FxRow, loadManifest, type MascotRow } from './mascot-manifest.ts'

/**
 * The Bulbo's choreography (spec 2026-12-09 "mascotte"): when the mascot is calm, hyped, jumping at the peak or
 * laughing after it, and where the 8-bit decorations pop. Pure timing and placement in output seconds and px;
 * the overlay (src/infra/mascot-overlay.ts) turns it into ffmpeg. No randomness: a render is reproducible.
 */

export interface Appearance {
  readonly sheet: 'bulbo' | 'fx' | 'logo'
  readonly row: MascotRow | FxRow | null
  readonly start: number
  readonly end: number
  /** Top-left of the scaled cell, output px. */
  readonly x: number
  readonly y: number
  readonly scale: number
  /** Loop the row's frames for the whole window, or play them once and hold the last. */
  readonly loop: boolean
  /** When the row's frames start counting, if not at `start`: the steps of one move share one animation. */
  readonly clock?: number
}

export interface MascotInput {
  readonly duration: number
  readonly peakSeconds: number | null
  readonly rate: readonly CountStep[]
  readonly stampAt: Point
  readonly badgeAt: Point
}

export const HYPE_FACTOR = 1.5
export const PEAK_LEAD = 0.2
export const PEAK_TAIL = 1.4
export const LAUGH_SECONDS = 2
export const MAX_FX = 3
export const SCALE = 6
/** A chat this slow is never hype, however quiet the rest of the clip. */
const MIN_HYPE_RATE = 2
/** Hype bursts shorter than this would only make the Bulbo flicker. */
const MIN_HYPE_SECONDS = 0.5
const LOGO_SCALE = 3
/** Hearts and arrows while hyped: one every so often, each living one play of its row. */
const HYPE_FX_EVERY = 0.35
/** Fixed offsets (x, y from the Bulbo's cell) for the hype decorations, used in turn. */
const HYPE_FX_SPOTS: readonly Point[] = [{ x: -10, y: -70 }, { x: 110, y: -90 }, { x: 50, y: -110 }, { x: 130, y: -60 }, { x: 10, y: -100 }]
/** The highest lit row of the heart and arrow cells in fx.png (the arrow's): it must stay under the captions. */
const RISING_FX_TOP_ROW = 2
/** Bolts and sparks around the stamp: offsets of their centres from it, alternating bolt and spark. */
const STAMP_FX_SPOTS: readonly Point[] = [{ x: -230, y: -90 }, { x: 220, y: -110 }, { x: -200, y: 100 }, { x: 235, y: 80 }, { x: 0, y: -175 }]
/** The hop at the peak: how long the arc lasts, in how many steps it is drawn, how far it leans toward the stamp. */
const HOP_SECONDS = 0.6
const HOP_STEPS = 6
const HOP_LEAN = 48
/** The first lit column of the peak row in bulbo.png: leaning, it must not cross the chat text's edge. */
const BULBO_LIT_LEFT = 3
const STAMP_FX_STAGGER = 0.08
const STAMP_FX_SECONDS = 1.1

interface Span {
  readonly start: number
  readonly end: number
}

const clampSpan = (span: Span, duration: number): Span => ({ start: Math.max(0, span.start), end: Math.min(duration, span.end) })
const alive = (span: Span): boolean => span.end > span.start

/** Keeps a scaled cell inside TikTok's safe zones. */
function placeInSafe(x: number, y: number, w: number, h: number): Point {
  return {
    x: Math.round(Math.min(Math.max(x, SAFE_ZONES.left), FRAME_W - SAFE_ZONES.right - w)),
    y: Math.round(Math.min(Math.max(y, SAFE_ZONES.top), FRAME_H - SAFE_ZONES.bottom - h)),
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

/** The stretches where the chat runs at 1.5× its usual speed or more. */
function hypeSpans(rate: readonly CountStep[], duration: number): Span[] {
  if (rate.length === 0) return []
  const threshold = Math.max(MIN_HYPE_RATE, HYPE_FACTOR * median(rate.map((step) => step.count)))
  const spans = rate.flatMap((step, k): Span[] => (step.count >= threshold ? [{ start: step.at, end: rate[k + 1]?.at ?? duration }] : []))
  const merged = spans.reduce<Span[]>((out, span) => {
    const last = out.at(-1)
    return last && last.end >= span.start ? [...out.slice(0, -1), { start: last.start, end: Math.max(last.end, span.end) }] : [...out, span]
  }, [])
  return merged.map((span) => clampSpan(span, duration)).filter((span) => span.end - span.start >= MIN_HYPE_SECONDS)
}

/** The peak inside the clip, or null when there is none to celebrate. */
const peakOf = (input: MascotInput): number | null =>
  input.peakSeconds !== null && input.peakSeconds >= 0 && input.peakSeconds < input.duration ? input.peakSeconds : null

const peakSpan = (peak: number): Span => ({ start: peak - PEAK_LEAD, end: peak + PEAK_TAIL })
const laughSpan = (peak: number): Span => ({ start: peak + PEAK_TAIL, end: peak + PEAK_TAIL + LAUGH_SECONDS })

interface Mood extends Span {
  readonly row: MascotRow
}

/** The Bulbo's moods, end to end over the clip: peak and laugh first, hype where the chat runs, idle elsewhere. */
function moods(input: MascotInput, peak: number | null): Mood[] {
  const { duration } = input
  const fixed: Mood[] = peak === null ? [] : [
    { row: 'peak' as const, ...clampSpan(peakSpan(peak), duration) },
    { row: 'laugh' as const, ...clampSpan(laughSpan(peak), duration) },
  ].filter(alive)
  const hype = hypeSpans(input.rate, duration)
  const cuts = [...new Set([0, duration, ...fixed.flatMap((m) => [m.start, m.end]), ...hype.flatMap((s) => [s.start, s.end])])]
    .filter((t) => t >= 0 && t <= duration)
    .sort((a, b) => a - b)
  const rowAt = (t: number): MascotRow =>
    fixed.find((m) => m.start <= t && t < m.end)?.row ?? (hype.some((s) => s.start <= t && t < s.end) ? 'hype' : 'idle')
  const pieces = cuts.slice(0, -1).map((start, k): Mood => {
    const end = cuts[k + 1] as number
    return { row: rowAt((start + end) / 2), start, end }
  }).filter(alive)
  return pieces.reduce<Mood[]>((out, piece) => {
    const last = out.at(-1)
    return last && last.row === piece.row ? [...out.slice(0, -1), { ...last, end: piece.end }] : [...out, piece]
  }, [])
}

interface Cells {
  readonly bulbo: { readonly w: number; readonly h: number }
  readonly fx: { readonly w: number; readonly h: number }
  readonly fxSeconds: number
  readonly logo: { readonly w: number; readonly h: number }
}

/** The Bulbo stands at the bottom of its column: feet on MASCOT_BOX's floor, centred as far as the safe zone lets it. */
function bulboSpot(cells: Cells): Point {
  const w = cells.bulbo.w * SCALE
  const h = cells.bulbo.h * SCALE
  return placeInSafe(MASCOT_BOX.x + MASCOT_BOX.w / 2 - w / 2, MASCOT_BOX.y + MASCOT_BOX.h - h, w, h)
}

const fxAt = (row: FxRow, span: Span, spot: Point, loop: boolean): Appearance => ({ sheet: 'fx', row, ...span, ...spot, scale: SCALE, loop })

/** Hearts and arrows rising over the Bulbo while it is hyped. */
function hypeFx(moodList: readonly Mood[], cells: Cells, duration: number): Appearance[] {
  const home = bulboSpot(cells)
  const size = { w: cells.fx.w * SCALE, h: cells.fx.h * SCALE }
  let index = 0
  return moodList.filter((m) => m.row === 'hype').flatMap((mood) => {
    const count = Math.max(1, Math.floor((mood.end - mood.start) / HYPE_FX_EVERY))
    return Array.from({ length: count }, (_, k) => {
      const offset = HYPE_FX_SPOTS[index % HYPE_FX_SPOTS.length] as Point
      const row: FxRow = index % 2 === 0 ? 'heart' : 'arrow'
      index += 1
      const start = mood.start + k * HYPE_FX_EVERY
      const floor = CAPTION_FLOOR - RISING_FX_TOP_ROW * SCALE
      const spot = placeInSafe(home.x + offset.x, Math.max(floor, home.y + offset.y), size.w, size.h)
      return fxAt(row, clampSpan({ start, end: start + cells.fxSeconds }, duration), spot, false)
    }).filter(alive)
  })
}

/** Bolts and sparks bursting round the IL PICCO stamp. */
function stampFx(input: MascotInput, peak: number, cells: Cells): Appearance[] {
  const size = { w: cells.fx.w * SCALE, h: cells.fx.h * SCALE }
  return STAMP_FX_SPOTS.map((offset, k) => {
    const start = peak + k * STAMP_FX_STAGGER
    const spot = placeInSafe(input.stampAt.x + offset.x - size.w / 2, input.stampAt.y + offset.y - size.h / 2, size.w, size.h)
    const row: FxRow = k % 2 === 0 ? 'bolt' : 'spark'
    return fxAt(row, clampSpan({ start, end: start + STAMP_FX_SECONDS }, input.duration), spot, true)
  }).filter(alive)
}

/** A «+1» out of the MSG/S counter each time the chat speeds up. */
function plusFx(rate: readonly CountStep[], cells: Cells, duration: number): Appearance[] {
  const anchor = rateAnchor()
  const size = { w: cells.fx.w * SCALE, h: cells.fx.h * SCALE }
  /** The «+1» is drawn from 14 px down its cell in the first frame: put that on the header's middle. */
  const spot = placeInSafe(anchor.x + 8, anchor.y - 18 * SCALE, size.w, size.h)
  return rate
    .filter((step, k) => step.count > (rate[k - 1]?.count ?? 0) && step.at >= 0 && step.at < duration)
    .map((step) => fxAt('plus', clampSpan({ start: step.at, end: step.at + cells.fxSeconds }, duration), spot, false))
    .filter(alive)
}

/** Drops decorations that would make more than MAX_FX alive at once; the peak's burst is exempt. */
function capFx(effects: readonly Appearance[], peak: number | null): Appearance[] {
  const inPeak = (t: number): boolean => peak !== null && t >= peak - PEAK_LEAD && t < peak + PEAK_TAIL
  const priority = (a: Appearance): number => (a.row === 'plus' ? 0 : 1)
  const ordered = [...effects].sort((a, b) => a.start - b.start || priority(a) - priority(b))
  return ordered.reduce<Appearance[]>((kept, effect) => {
    const overlapping = kept.filter((k) => k.start < effect.end && effect.start < k.end && !(k.row === 'bolt' || k.row === 'spark'))
    const crowded = [effect.start, ...overlapping.map((k) => k.end)].some(
      (t) => t >= effect.start && t < effect.end && !inPeak(t) && overlapping.filter((k) => k.start <= t && t < k.end).length >= MAX_FX,
    )
    return crowded ? kept : [...kept, effect]
  }, [])
}

function logoAppearance(input: MascotInput, peak: number, cells: Cells): Appearance[] {
  const start = badgeLanding(peak)
  if (start >= input.duration) return []
  const w = cells.logo.w * LOGO_SCALE
  const h = cells.logo.h * LOGO_SCALE
  const spot = placeInSafe(input.badgeAt.x - 40, input.badgeAt.y - h / 2, w, h)
  return [{ sheet: 'logo', row: null, start, end: input.duration, ...spot, scale: LOGO_SCALE, loop: false }]
}

function cellsOf(): Cells {
  const manifest = loadManifest()
  return {
    bulbo: manifest.bulbo.cell,
    fx: manifest.fx.cell,
    fxSeconds: Math.max(...Object.values(manifest.fx.rows)) / manifest.fx.fps,
    logo: { w: manifest.logo.w, h: manifest.logo.h },
  }
}

/**
 * The peak window as a hop: at home until the peak, then an arc leaning toward the stamp and back to the column,
 * then at home until the window ends. It never climbs over the captions nor leans over the chat text, so the arc is
 * short by design: mostly a jump up, with what lean the text's edge leaves.
 */
function hop(mood: Mood, peak: number, home: Point, stampAt: Point, cells: Cells): Appearance[] {
  const w = cells.bulbo.w * SCALE
  const h = cells.bulbo.h * SCALE
  const rise = Math.max(0, home.y - CAPTION_FLOOR)
  const textEdge = TEXT_RIGHT - BULBO_LIT_LEFT * SCALE
  const lean = Math.max(Math.sign(stampAt.x - home.x) * HOP_LEAN, Math.min(0, textEdge - home.x))
  const step = HOP_SECONDS / HOP_STEPS
  const at = (u: number): Point => placeInSafe(
    Math.round(home.x + lean * Math.sin(Math.PI * u)), Math.round(home.y - rise * 4 * u * (1 - u)), w, h,
  )
  const arc = Array.from({ length: HOP_STEPS }, (_, k) => ({ start: peak + k * step, end: peak + (k + 1) * step, spot: at((k + 0.5) / HOP_STEPS) }))
  const spans = [{ start: mood.start, end: peak, spot: home }, ...arc, { start: peak + HOP_SECONDS, end: mood.end, spot: home }]
  return spans
    .map(({ start, end, spot }) => ({ start: Math.max(mood.start, start), end: Math.min(mood.end, end), spot }))
    .filter((span) => span.end > span.start)
    .map((span): Appearance => ({
      sheet: 'bulbo', row: 'peak', start: span.start, end: span.end, ...span.spot, scale: SCALE, loop: false, clock: mood.start,
    }))
}

/** Everything the mascot layer shows over a clip of `input.duration` output seconds. */
export function mascotTimeline(input: MascotInput): Appearance[] {
  if (!(input.duration > 0)) return []
  const cells = cellsOf()
  const peak = peakOf(input)
  const moodList = moods(input, peak)
  const home = bulboSpot(cells)
  const bulbo = moodList.flatMap((mood): Appearance[] => (mood.row === 'peak' && peak !== null
    ? hop(mood, peak, home, input.stampAt, cells)
    : [{ sheet: 'bulbo', row: mood.row, start: mood.start, end: mood.end, ...home, scale: SCALE, loop: true }]))
  const effects = capFx([
    ...hypeFx(moodList, cells, input.duration),
    ...plusFx(input.rate, cells, input.duration),
    ...(peak === null ? [] : stampFx(input, peak, cells)),
  ], peak)
  return [...bulbo, ...effects, ...(peak === null ? [] : logoAppearance(input, peak, cells))]
}
