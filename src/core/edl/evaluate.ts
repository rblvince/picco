/**
 * The project resolved at one instant. Shared by the canvas preview (every frame) and the ffmpeg
 * compiler's tests (sampling its expressions), so both agree on every curve. Pure, no Node imports.
 */
import { keptSpans, spanOffsets, spansDuration } from '../cuts.ts'
import type { Animatable, ClipProject, Ease, Keyframe, LayerKind, Seconds, TransformProp } from './types.ts'
import { TRANSFORM_PROPS } from './types.ts'

export type ResolvedTransform = { readonly [P in TransformProp]: number }

export interface ResolvedLayer {
  readonly id: string
  readonly kind: LayerKind
  /** Inside the range and its own visible span; opacity 0 still counts as visible. */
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
  const inRange = inSpan(t, project.range.start, project.range.end)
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

const kept = (project: ClipProject) => keptSpans(project.range.start, project.range.end, project.cuts)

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
