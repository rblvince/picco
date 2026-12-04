/**
 * Pure edits of the clip project: each returns a new project and never touches its input.
 * Edits that would make the clip too short are ignored and return the same project, so the UI can
 * simply not react. Anything else the schema would refuse (unknown id, locked layer, a value out of
 * bounds, a keyframe a text cannot render, a limit exceeded) throws EdlError: an op never returns a
 * project that a save would reject.
 */
import { MIN_CUT_SECONDS, MIN_KEPT_SECONDS, spansDuration } from '../cuts.ts'
import { MAX_GAIN_DB, MIN_CLIP_SECONDS, MIN_GAIN_DB, projectSchema } from './schema.ts'
import { extentOf, isChronological, nextSegmentId } from './segments.ts'
import type { Animatable, ClipProject, Ease, Finish, Keyframe, Layer, Seconds, Segment, Span, TextLayer, TransformProp, VideoLayer } from './types.ts'

export class EdlError extends Error {
  override readonly name = 'EdlError'
}

type Transformed = VideoLayer | TextLayer

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)

function indexOf(project: ClipProject, id: string): number {
  const index = project.layers.findIndex((layer) => layer.id === id)
  if (index < 0) throw new EdlError(`Unknown layer "${id}"`)
  return index
}

/** The edited project, or EdlError with the schema's first reason. */
function checked(next: ClipProject): ClipProject {
  const result = projectSchema.safeParse(next)
  if (!result.success) throw new EdlError(result.error.issues[0]?.message ?? 'Invalid project')
  return next
}

const withLayers = (project: ClipProject, layers: readonly Layer[]): ClipProject => checked({ ...project, layers })

export function addLayer(project: ClipProject, layer: Layer, index: number = project.layers.length): ClipProject {
  if (project.layers.some((existing) => existing.id === layer.id)) throw new EdlError(`Layer "${layer.id}" already exists`)
  const at = clamp(index, 0, project.layers.length)
  return withLayers(project, [...project.layers.slice(0, at), layer, ...project.layers.slice(at)])
}

export function removeLayer(project: ClipProject, id: string): ClipProject {
  const index = indexOf(project, id)
  return withLayers(project, project.layers.filter((_, i) => i !== index))
}

/** Moves a layer to `index` in the stack (0 is the bottom), clamped. */
export function moveLayer(project: ClipProject, id: string, index: number): ClipProject {
  const from = indexOf(project, id)
  const layer = project.layers[from] as Layer
  const rest = project.layers.filter((_, i) => i !== from)
  const at = clamp(index, 0, rest.length)
  return withLayers(project, [...rest.slice(0, at), layer, ...rest.slice(at)])
}

/** Replaces a layer with what `update` returns; id and kind are fixed. Works on locked layers (to unlock them). */
export function updateLayer(project: ClipProject, id: string, update: (layer: Layer) => Layer): ClipProject {
  const index = indexOf(project, id)
  const current = project.layers[index] as Layer
  const next = update(current)
  if (next.id !== current.id || next.kind !== current.kind) throw new EdlError(`A layer cannot change id or kind ("${id}")`)
  return withLayers(project, project.layers.map((layer, i) => (i === index ? next : layer)))
}

/** Same frame: closer than half a frame. */
const sameFrame = (project: ClipProject, a: Seconds, b: Seconds): boolean => Math.abs(a - b) < 0.5 / project.source.fps

function updateTransform(
  project: ClipProject,
  id: string,
  prop: TransformProp,
  update: (value: Animatable) => Animatable,
): ClipProject {
  const layer = project.layers[indexOf(project, id)] as Layer
  if (layer.locked) throw new EdlError(`Layer "${id}" is locked`)
  if (layer.kind !== 'video' && layer.kind !== 'text') throw new EdlError(`Layer "${id}" has no transform`)
  return updateLayer(project, id, () => {
    const transformed = layer as Transformed
    return { ...transformed, transform: { ...transformed.transform, [prop]: update(transformed.transform[prop]) } }
  })
}

const insertSorted = (keyframes: readonly Keyframe[], keyframe: Keyframe): Keyframe[] =>
  [...keyframes, keyframe].sort((a, b) => a.t - b.t)

/** Sets a property at time t: replaces a constant, or updates/inserts the keyframe at t. */
export function setProperty(project: ClipProject, id: string, prop: TransformProp, value: number, t: Seconds): ClipProject {
  return updateTransform(project, id, prop, (current) => {
    if (typeof current === 'number') return value
    const hit = current.findIndex((kf) => sameFrame(project, kf.t, t))
    if (hit < 0) return insertSorted(current, { t, value, ease: 'linear' })
    return current.map((kf, i) => (i === hit ? { ...kf, value } : kf))
  })
}

/**
 * The keyframe button: adds a keyframe at t holding `value` (the value shown at t), or removes the
 * one already there. Removing the last keyframe leaves its value as a constant.
 */
export function toggleKeyframe(project: ClipProject, id: string, prop: TransformProp, t: Seconds, value: number): ClipProject {
  return updateTransform(project, id, prop, (current) => {
    if (typeof current === 'number') return [{ t, value, ease: 'linear' }]
    const hit = current.find((kf) => sameFrame(project, kf.t, t))
    if (!hit) return insertSorted(current, { t, value, ease: 'linear' })
    const rest = current.filter((kf) => kf !== hit)
    return rest.length > 0 ? rest : hit.value
  })
}

export function setKeyframeEase(project: ClipProject, id: string, prop: TransformProp, t: Seconds, ease: Ease): ClipProject {
  return updateTransform(project, id, prop, (current) => {
    const hit = typeof current === 'number' ? -1 : current.findIndex((kf) => sameFrame(project, kf.t, t))
    if (typeof current === 'number' || hit < 0) throw new EdlError(`No keyframe at ${t}s on ${prop} of "${id}"`)
    return current.map((kf, i) => (i === hit ? { ...kf, ease } : kf))
  })
}

const longEnough = (segments: readonly Segment[]): boolean =>
  segments.length > 0 && spansDuration(segments.map((s) => s.source)) >= MIN_CLIP_SECONDS

/** The project with these segments, blades outside them dropped; throws EdlError when the schema refuses it. */
export const withSegments = (project: ClipProject, segments: readonly Segment[]): ClipProject => {
  const extent = extentOf({ segments })
  return checked({ ...project, segments, blades: project.blades.filter((t) => t > extent.start && t < extent.end) })
}

const touchEdge = (a: Seconds, b: Seconds): boolean => Math.abs(a - b) < 1e-6

/**
 * Trims a chronological clip to `range`, clamped to the source: segments are cut to it, and the first
 * and last widen when the range reaches past them. A reordered clip has no range: unchanged, like a
 * result too short.
 */
export function setRange(project: ClipProject, range: Span): ClipProject {
  const { source } = project
  const next = { start: clamp(range.start, source.start, source.end), end: clamp(range.end, source.start, source.end) }
  if (!Number.isFinite(next.start) || !Number.isFinite(next.end) || !isChronological(project)) return project
  const extent = extentOf(project)
  const trimmed = project.segments
    .map((segment) => ({ ...segment, source: { start: Math.max(segment.source.start, next.start), end: Math.min(segment.source.end, next.end) } }))
    .filter((segment) => segment.source.end - segment.source.start >= MIN_KEPT_SECONDS)
  const segments = trimmed.map((segment, i) => {
    const start = i === 0 && next.start < extent.start ? next.start : segment.source.start
    const end = i === trimmed.length - 1 && next.end > extent.end ? next.end : segment.source.end
    return { ...segment, source: { start, end } }
  })
  if (!longEnough(segments)) return project
  return withSegments(project, segments)
}

/** Adds a blade point strictly inside the clip; a duplicate (same frame) or outside point is ignored. */
export function blade(project: ClipProject, t: Seconds): ClipProject {
  const extent = extentOf(project)
  if (t <= extent.start || t >= extent.end || project.blades.some((b) => sameFrame(project, b, t))) return project
  return checked({ ...project, blades: [...project.blades, t].sort((a, b) => a - b) })
}

export function removeBlade(project: ClipProject, t: Seconds): ClipProject {
  return { ...project, blades: project.blades.filter((b) => !sameFrame(project, b, t)) }
}

/** The clip's extent split at the blades, in order. */
export function bladeSegments(project: ClipProject): Span[] {
  const extent = extentOf(project)
  const edges = [extent.start, ...project.blades, extent.end]
  return edges.slice(1).map((end, i) => ({ start: edges[i] as number, end }))
}

/**
 * Removes the VOD stretch `span` from every segment that shows it (a repeat loses it too), splitting
 * where needed; blades it covers go away. A stray click or too short a result: unchanged.
 */
export function rippleDelete(project: ClipProject, span: Span): ClipProject {
  const low = Math.min(span.start, span.end)
  const high = Math.max(span.start, span.end)
  if (high - low < MIN_CUT_SECONDS) return project
  let ids = project.segments
  const segments = project.segments.flatMap((segment): Segment[] => {
    const { start, end } = segment.source
    if (high <= start || low >= end) return [segment]
    const before = { ...segment, source: { start, end: Math.max(start, low) } }
    const afterId = nextSegmentId(ids)
    const after = { id: afterId, source: { start: Math.min(end, high), end } }
    ids = [...ids, after]
    return [before, after].filter((piece) => piece.source.end - piece.source.start >= MIN_KEPT_SECONDS)
  })
  if (segments.length === project.segments.length && segments.every((s, i) => s === project.segments[i])) return project
  if (!longEnough(segments)) return project
  const next = withSegments(project, segments)
  return { ...next, blades: next.blades.filter((t) => t < low || t > high) }
}

/** Plays a gap again: joins the two neighbouring segments whose edges meet it. Anything else: unchanged. */
export function restoreGap(project: ClipProject, gap: Span): ClipProject {
  const index = project.segments.findIndex(
    (segment, i) => touchEdge(segment.source.end, gap.start) && touchEdge(project.segments[i + 1]?.source.start ?? Number.NaN, gap.end),
  )
  if (index < 0) return project
  const first = project.segments[index] as Segment
  const second = project.segments[index + 1] as Segment
  const joined = { ...first, source: { start: first.source.start, end: second.source.end } }
  return withSegments(project, [...project.segments.slice(0, index), joined, ...project.segments.slice(index + 2)])
}

export function setFinish(project: ClipProject, patch: Partial<Finish>): ClipProject {
  return checked({ ...project, finish: { ...project.finish, ...patch } })
}

export function setAudio(project: ClipProject, patch: Partial<ClipProject['audio']>): ClipProject {
  const audio = { ...project.audio, ...patch }
  return checked({ ...project, audio: { ...audio, gainDb: clamp(audio.gainDb, MIN_GAIN_DB, MAX_GAIN_DB) } })
}
