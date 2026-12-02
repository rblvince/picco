/**
 * Pure edits of the clip project: each returns a new project and never touches its input.
 * Edits that would make the clip too short are ignored and return the same project, so the UI can
 * simply not react. Anything else the schema would refuse (unknown id, locked layer, a value out of
 * bounds, a keyframe a text cannot render, a limit exceeded) throws EdlError: an op never returns a
 * project that a save would reject.
 */
import { addCut, keptSpans, spansDuration } from '../cuts.ts'
import { MAX_GAIN_DB, MIN_CLIP_SECONDS, MIN_GAIN_DB, projectSchema } from './schema.ts'
import type { Animatable, ClipProject, Ease, Finish, Keyframe, Layer, Seconds, Span, TextLayer, TransformProp, VideoLayer } from './types.ts'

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

const longEnough = (range: Span, cuts: readonly Span[]): boolean =>
  range.end - range.start >= MIN_CLIP_SECONDS && spansDuration(keptSpans(range.start, range.end, cuts)) >= MIN_CLIP_SECONDS

/** Trims to `range`, clamped to the source; blades left outside are dropped. Too short: unchanged. */
export function setRange(project: ClipProject, range: Span): ClipProject {
  const { source } = project
  const next = { start: clamp(range.start, source.start, source.end), end: clamp(range.end, source.start, source.end) }
  if (!Number.isFinite(next.start) || !Number.isFinite(next.end) || !longEnough(next, project.cuts)) return project
  return checked({ ...project, range: next, blades: project.blades.filter((t) => t > next.start && t < next.end) })
}

/** Adds a blade point strictly inside the range; a duplicate (same frame) or outside point is ignored. */
export function blade(project: ClipProject, t: Seconds): ClipProject {
  const { range, blades } = project
  if (t <= range.start || t >= range.end || blades.some((b) => sameFrame(project, b, t))) return project
  return checked({ ...project, blades: [...blades, t].sort((a, b) => a - b) })
}

export function removeBlade(project: ClipProject, t: Seconds): ClipProject {
  return { ...project, blades: project.blades.filter((b) => !sameFrame(project, b, t)) }
}

/** The range split at the blades, in order. */
export function bladeSegments(project: ClipProject): Span[] {
  const edges = [project.range.start, ...project.blades, project.range.end]
  return edges.slice(1).map((end, i) => ({ start: edges[i] as number, end }))
}

/** Removes `span` and closes the gap (a cut); blades it covers go away. Too short a result: unchanged. */
export function rippleDelete(project: ClipProject, span: Span): ClipProject {
  const { range } = project
  const cuts = addCut(project.cuts, span, range.start, range.end)
  if (cuts.length === project.cuts.length && cuts.every((cut, i) => cut === project.cuts[i])) return project
  if (!longEnough(range, cuts)) return project
  const low = Math.min(span.start, span.end)
  const high = Math.max(span.start, span.end)
  return checked({ ...project, cuts, blades: project.blades.filter((t) => t < low || t > high) })
}

export function setFinish(project: ClipProject, patch: Partial<Finish>): ClipProject {
  return checked({ ...project, finish: { ...project.finish, ...patch } })
}

export function setAudio(project: ClipProject, patch: Partial<ClipProject['audio']>): ClipProject {
  const audio = { ...project.audio, ...patch }
  return checked({ ...project, audio: { ...audio, gainDb: clamp(audio.gainDb, MIN_GAIN_DB, MAX_GAIN_DB) } })
}
