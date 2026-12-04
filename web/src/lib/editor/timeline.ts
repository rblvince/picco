/**
 * The timeline's logic (spec §7.3): pointer to time, snapping, blade segments, shuttle and the editing keys.
 * Pure: the components only measure the track and dispatch what these functions return.
 */
import { bladeSegments, restoreGap } from '../../../../src/core/edl/ops.ts'
import { TRANSFORM_PROPS, type ClipProject, type Layer, type Span } from '../../../../src/core/edl/types.ts'

/** Spec §7.3: the playhead, blades and in/out edges catch a target within this many pixels. */
export const SNAP_PX = 8
/** ⇧ with ←/→ moves this far instead of one frame. */
const BIG_STEP_SECONDS = 0.5
/** Ruler steps in seconds, the first that leaves at most MAX_TICKS labels wins. */
const TICK_STEPS = [1, 5, 10, 30, 60, 300] as const
const MAX_TICKS = 14

export interface TrackBox {
  readonly left: number
  readonly width: number
}

/** Source seconds under `clientX`, clamped to the visible span. */
export function timeAt(clientX: number, box: TrackBox, view: Span): number {
  if (box.width <= 0) return view.start
  const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width))
  return view.start + ratio * (view.end - view.start)
}

export interface ChatActivity {
  readonly peakAt: number
  readonly buckets: readonly { readonly start: number; readonly messages: number }[]
  readonly bucketSeconds: number
}

/** Middles of the chat buckets busier than both neighbours. */
function chatMaxima({ buckets, bucketSeconds }: ChatActivity): number[] {
  return buckets
    .filter((bucket, i) => {
      const before = buckets[i - 1]?.messages ?? -1
      const after = buckets[i + 1]?.messages ?? -1
      return bucket.messages > 0 && bucket.messages > before && bucket.messages > after
    })
    .map((bucket) => bucket.start + bucketSeconds / 2)
}

/** Keyframe times of one layer across its animated properties, sorted, without repeats. */
export function layerKeyframes(layer: Layer): number[] {
  if (!('transform' in layer)) return []
  const times = TRANSFORM_PROPS.flatMap((prop) => {
    const value = layer.transform[prop]
    return typeof value === 'number' ? [] : value.map((keyframe) => keyframe.t)
  })
  return [...new Set(times)].sort((a, b) => a - b)
}

/** Every time worth catching, inside the source, sorted and without repeats. */
export function snapTargets(project: ClipProject, chat: ChatActivity): number[] {
  const { source } = project
  const all = [
    chat.peakAt,
    ...project.segments.flatMap((segment) => [segment.source.start, segment.source.end]),
    ...project.blades,
    ...project.layers.flatMap(layerKeyframes),
    ...chatMaxima(chat),
  ]
  return [...new Set(all.filter((t) => t >= source.start && t <= source.end))].sort((a, b) => a - b)
}

/** The nearest target within SNAP_PX, or `t` itself. */
export function snap(t: number, targets: readonly number[], secondsPerPx: number): number {
  const reach = SNAP_PX * secondsPerPx
  let best = t
  let distance = reach
  for (const target of targets) {
    const d = Math.abs(target - t)
    if (d <= distance) {
      best = target
      distance = d
    }
  }
  return best
}

/** The blade segment that contains `t`; null outside the range. */
export function segmentAt(project: ClipProject, t: number): Span | null {
  return bladeSegments(project).find((segment) => t >= segment.start && t < segment.end) ?? null
}

export type ShuttleKey = 'j' | 'k' | 'l'

/** J/K/L: back, stop, forward; the same direction twice is 2×. */
export function nextShuttle(rate: number, key: ShuttleKey): number {
  if (key === 'k') return 0
  if (key === 'l') return rate >= 1 ? 2 : 1
  return rate <= -1 ? -2 : -1
}

/** One frame (or half a second) forward or back, inside the source. */
export function frameStep(project: ClipProject, vod: number, direction: 1 | -1, big: boolean): number {
  const delta = big ? BIG_STEP_SECONDS : 1 / project.source.fps
  return Math.min(project.source.end, Math.max(project.source.start, vod + direction * delta))
}

/** What the focused element is, as far as the editing keys care. */
export interface KeyTarget {
  readonly tag: string
  /** The `type` of an input element; empty for anything else. */
  readonly type: string
  readonly editable: boolean
  /** Marked `data-arrows`: a slider or a rectangle that moves with the arrows. */
  readonly arrows: boolean
  /** Inside `data-cuts` (the transcript): Canc there cuts the selected words, not the segment. */
  readonly cuts: boolean
}

/** Inputs that take no typing: they use only Space/Enter or the arrows, so J/K/L/I/O/B keep working on them. */
const PRESSED_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image'])
const ARROW_INPUTS = new Set(['range'])
const PRESSING_CODES = new Set(['Space', 'Enter'])
const CUTTING_CODES = new Set(['Backspace', 'Delete'])

const typesText = (target: KeyTarget): boolean =>
  target.editable || target.tag === 'TEXTAREA' || (target.tag === 'INPUT' && !PRESSED_INPUTS.has(target.type) && !ARROW_INPUTS.has(target.type))

/** True when the focused element keeps the key for itself instead of the editor. */
export function targetOwnsKey(target: KeyTarget, code: string): boolean {
  if (typesText(target)) return true
  if (target.cuts && CUTTING_CODES.has(code)) return true
  const arrow = code.startsWith('Arrow')
  if (arrow && (target.arrows || target.tag === 'SELECT' || ARROW_INPUTS.has(target.type))) return true
  const pressing = target.tag === 'BUTTON' || target.tag === 'SELECT' || (target.tag === 'INPUT' && PRESSED_INPUTS.has(target.type))
  return pressing && PRESSING_CODES.has(code)
}

export interface KeyInput {
  readonly key: string
  readonly code: string
  readonly shiftKey: boolean
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
}

export type EditorAction =
  | { readonly kind: 'toggle' | 'in' | 'out' | 'blade' | 'ripple' | 'undo' | 'redo' | 'prevClip' | 'nextClip' }
  | { readonly kind: 'shuttle'; readonly key: ShuttleKey }
  | { readonly kind: 'step'; readonly direction: 1 | -1; readonly big: boolean }
  | { readonly kind: 'trim'; readonly edge: 'start' | 'end' }

const PLAIN: Readonly<Record<string, EditorAction>> = {
  Space: { kind: 'toggle' },
  KeyJ: { kind: 'shuttle', key: 'j' },
  KeyK: { kind: 'shuttle', key: 'k' },
  KeyL: { kind: 'shuttle', key: 'l' },
  KeyI: { kind: 'in' },
  KeyO: { kind: 'out' },
  KeyB: { kind: 'blade' },
  KeyQ: { kind: 'trim', edge: 'start' },
  KeyW: { kind: 'trim', edge: 'end' },
  Backspace: { kind: 'ripple' },
  Delete: { kind: 'ripple' },
}

/**
 * The editing keys of spec §7.3, read by physical key so ⌥J still means J on a Mac. ⌥J/⌥K take over the
 * neighbour-clip move that plain J/K do in the review step.
 */
export function editorAction(input: KeyInput): EditorAction | null {
  const command = input.metaKey || input.ctrlKey
  if (command) {
    if (input.code !== 'KeyZ' || input.altKey) return null
    return input.shiftKey ? { kind: 'redo' } : { kind: 'undo' }
  }
  if (input.altKey) {
    if (input.code === 'KeyJ') return { kind: 'nextClip' }
    if (input.code === 'KeyK') return { kind: 'prevClip' }
    return null
  }
  if (input.code === 'ArrowLeft' || input.code === 'ArrowRight') {
    return { kind: 'step', direction: input.code === 'ArrowLeft' ? -1 : 1, big: input.shiftKey }
  }
  return PLAIN[input.code] ?? null
}

/** Undoes one ripple delete: the gap plays again, joining the two segments around it. */
export const restoreCut = (project: ClipProject, cut: Span): ClipProject => restoreGap(project, cut)

/** Round-second marks for the ruler over `view`. */
export function rulerTicks(view: Span): number[] {
  const length = view.end - view.start
  const step = TICK_STEPS.find((s) => length / s <= MAX_TICKS) ?? TICK_STEPS.at(-1) ?? 1
  const first = Math.ceil(view.start / step) * step
  return Array.from({ length: Math.floor((view.end - first) / step) + 1 }, (_, i) => first + i * step)
}
