/**
 * The project resolved at one instant. Shared by the canvas preview (every frame) and the ffmpeg
 * compiler's tests (sampling its expressions), so both agree on every curve. Pure, no Node imports.
 */
import { spanOffsets, spansDuration } from '../cuts.ts'
import { extentOf } from './segments.ts'
import type { Animatable, ClipProject, Ease, Keyframe, LayerKind, Seconds, Span, TransformProp } from './types.ts'
import { TRANSFORM_PROPS } from './types.ts'

export type ResolvedTransform = { readonly [P in TransformProp]: number }

export interface ResolvedLayer {
  readonly id: string
  readonly kind: LayerKind
  /** Inside the clip's extent and its own visible span; opacity 0 still counts as visible. */
  readonly visible: boolean
  /** Null for layers without a transform (backdrop, rect). */
  readonly transform: ResolvedTransform | null
}

const clamp01 = (u: number): number => Math.min(Math.max(u, 0), 1)

/** Progress u (0–1) along a segment, shaped by its ease. `hold` stays at 0 until the next keyframe. */
export function applyEase(ease: Ease, u: number): number {
  const p = clamp01(u)
  switch (ease) {
    case 'linear':
      return p
    case 'easeIn':
      return p * p
    case 'easeOut':
      return 1 - (1 - p) * (1 - p)
    case 'easeInOut':
      return p * p * (3 - 2 * p)
    case 'hold':
      return 0
  }
}

/** Value at VOD time t: constant before the first and after the last keyframe, eased in between. */
export function valueAt(value: Animatable, t: Seconds): number {
  if (typeof value === 'number') return value
  const first = value[0] as Keyframe
  const last = value[value.length - 1] as Keyframe
  if (t <= first.t) return first.value
  if (t >= last.t) return last.value
  const index = value.findIndex((kf, i) => t >= kf.t && t < (value[i + 1] as Keyframe).t)
  const from = value[index] as Keyframe
  const to = value[index + 1] as Keyframe
  return from.value + (to.value - from.value) * applyEase(from.ease, (t - from.t) / (to.t - from.t))
}

const inSpan = (t: Seconds, start: Seconds, end: Seconds): boolean => t >= start && t < end

/** Every layer, bottom to top, at VOD time t. */
export function evaluate(project: ClipProject, t: Seconds): ResolvedLayer[] {
  const extent = extentOf(project)
  const inRange = inSpan(t, extent.start, extent.end)
  return project.layers.map((layer) => ({
    id: layer.id,
    kind: layer.kind,
    visible: inRange && (layer.visible === null || inSpan(t, layer.visible.start, layer.visible.end)),
    transform:
      'transform' in layer
        ? (Object.fromEntries(TRANSFORM_PROPS.map((prop) => [prop, valueAt(layer.transform[prop], t)])) as ResolvedTransform)
        : null,
  }))
}

/** The VOD stretches played, in playback order (segments may be reordered or repeated). */
export const keptSpansOf = (project: ClipProject): Span[] => project.segments.map((segment) => segment.source)
const kept = keptSpansOf

/**
 * Output seconds at VOD time `vod`, at its first showing. A moment no segment shows lands where the
 * next later segment starts (or at the end), so for a chronological edit this is the plain clamp.
 */
export function outputAt(spans: readonly Span[], vod: Seconds): Seconds {
  const offsets = spanOffsets(spans)
  const inside = spans.findIndex((span) => vod >= span.start && vod < span.end)
  if (inside >= 0) return (offsets[inside] as number) + vod - (spans[inside] as Span).start
  const later = spans.reduce<number>((best, span, i) => {
    if (span.start <= vod) return best
    return best < 0 || span.start < (spans[best] as Span).start ? i : best
  }, -1)
  return later >= 0 ? (offsets[later] as number) : spansDuration(spans)
}

/**
 * Where a VOD stretch plays in the output: one window per showing, sorted, touching ones joined.
 * A repeated segment repeats what it covers (a subtitle, a visible layer).
 */
export function outputSpansOf(spans: readonly Span[], vod: Span): Span[] {
  const offsets = spanOffsets(spans)
  const pieces = spans
    .flatMap((span, i) => {
      const start = Math.max(span.start, vod.start)
      const end = Math.min(span.end, vod.end)
      if (end <= start) return []
      const offset = (offsets[i] as number) - span.start
      return [{ start: start + offset, end: end + offset }]
    })
    .sort((a, b) => a.start - b.start)
  return pieces.reduce<Span[]>((joined, piece) => {
    const last = joined.at(-1)
    if (last && piece.start <= last.end + 1e-9) return [...joined.slice(0, -1), { start: last.start, end: Math.max(last.end, piece.end) }]
    return [...joined, piece]
  }, [])
}

/** Seconds of the edited clip, cuts removed. */
export const outputDuration = (project: ClipProject): Seconds => spansDuration(kept(project))

/** VOD time shown at `outputT` seconds into the edited clip, or null outside it. */
export function vodTimeAt(project: ClipProject, outputT: Seconds): Seconds | null {
  const spans = kept(project)
  const offsets = spanOffsets(spans)
  const index = spans.findIndex((span, i) => {
    const offset = offsets[i] as number
    return outputT >= offset && outputT < offset + span.end - span.start
  })
  if (index < 0) return null
  return (spans[index]?.start as number) + outputT - (offsets[index] as number)
}

/** One output frame (the render runs at 30 fps): the shortest fade, and how long a hold takes to jump. */
export const OUTPUT_FRAME: Seconds = 1 / 30

export interface Fade {
  readonly kind: 'in' | 'out'
  /** Output seconds. */
  readonly start: Seconds
  readonly duration: Seconds
}

/** The fades of a 0↔1 opacity ramp, in output time; a hold jumps on the frame before the next keyframe. */
export function fadesOf(spans: readonly Span[], keyframes: readonly Keyframe[]): Fade[] {
  return keyframes.slice(1).flatMap((to, i) => {
    const from = keyframes[i] as Keyframe
    if (from.value === to.value) return []
    const end = outputAt(spans, to.t)
    const start = Math.max(0, from.ease === 'hold' ? end - OUTPUT_FRAME : outputAt(spans, from.t))
    return [{ kind: to.value > from.value ? 'in' : 'out', start, duration: Math.max(end - start, OUTPUT_FRAME) } as const]
  })
}

/** A still is frozen, so its length is free: well above MIN_KEPT_SECONDS, which drops shorter spans. */
const STILL_SECONDS: Seconds = 1

export interface Still {
  /** The VOD moment frozen. */
  readonly vod: Seconds
  /** One segment at `vod`, with every value constant and only the layers shown then. */
  readonly project: ClipProject
}

/** The project frozen at `outputT` seconds into the edited clip, for a still preview; null outside it. */
export function stillAt(project: ClipProject, outputT: Seconds): Still | null {
  const vod = vodTimeAt(project, outputT)
  if (vod === null) return null
  const resolved = evaluate(project, vod)
  const layers = project.layers.flatMap((layer, i) => {
    const now = resolved[i] as ResolvedLayer
    if (!now.visible) return []
    if (!('transform' in layer) || now.transform === null) return [{ ...layer, visible: null }]
    return [{ ...layer, visible: null, transform: now.transform }]
  })
  return { vod, project: { ...project, segments: [{ id: 'still', source: { start: vod, end: vod + STILL_SECONDS } }], blades: [], layers } }
}
