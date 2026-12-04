/**
 * The inspector's pure side (spec §7.4): which fields a layer has, their values at the playhead, display
 * units, and a guard so an edit the schema would refuse never reaches the history (or the autosave).
 */
import { valueAt } from '../../../../src/core/edl/evaluate.ts'
import { extentOf } from '../../../../src/core/edl/segments.ts'
import { addLayer, toggleKeyframe, updateLayer } from '../../../../src/core/edl/ops.ts'
import { MAX_ROTATION, MAX_SCALE, MIN_SCALE, projectSchema } from '../../../../src/core/edl/schema.ts'
import type { Box, ClipProject, Keyframe, Layer, Seconds, ShapeLayer, Span, TextLayer, TransformProp, VideoLayer } from '../../../../src/core/edl/types.ts'

export interface Field {
  readonly prop: TransformProp
  readonly label: string
  readonly unit: string
  /** False when the value must stay a constant (a text's scale and rotation). */
  readonly animatable: boolean
}

const FIELDS: readonly Omit<Field, 'animatable'>[] = [
  { prop: 'x', label: 'X', unit: 'px' },
  { prop: 'y', label: 'Y', unit: 'px' },
  { prop: 'scale', label: 'Scala', unit: '%' },
  { prop: 'rotation', label: 'Rotazione', unit: '°' },
  { prop: 'opacity', label: 'Opacità', unit: '%' },
]

/** Positions may leave the frame for slide-ins, within the schema's bound. */
const MAX_OFFSET = 5000
const LIMITS: Readonly<Record<TransformProp, readonly [number, number]>> = {
  x: [-MAX_OFFSET, MAX_OFFSET],
  y: [-MAX_OFFSET, MAX_OFFSET],
  scale: [MIN_SCALE, MAX_SCALE],
  rotation: [-MAX_ROTATION, MAX_ROTATION],
  opacity: [0, 1],
}
const PERCENT = new Set<TransformProp>(['scale', 'opacity'])
const TEXT_CONSTANT = new Set<TransformProp>(['scale', 'rotation'])

export function fieldsFor(layer: Layer): Field[] {
  if (layer.kind !== 'video' && layer.kind !== 'text') return []
  return FIELDS.map((field) => ({ ...field, animatable: layer.kind === 'video' || !TEXT_CONSTANT.has(field.prop) }))
}

const round = (value: number, places: number): number => Math.round(value * 10 ** places) / 10 ** places
const clamp = (value: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, value))

export const toDisplay = (prop: TransformProp, value: number): number => round(PERCENT.has(prop) ? value * 100 : value, 1)

export const fromDisplay = (prop: TransformProp, shown: number): number =>
  clamp(PERCENT.has(prop) ? shown / 100 : shown, LIMITS[prop])

export interface PropertyState {
  readonly value: number
  readonly animated: boolean
  /** The keyframe on the playhead's frame, if any. */
  readonly keyframe: Keyframe | null
}

export function propertyAt(layer: Layer, prop: TransformProp, t: Seconds, fps: number): PropertyState {
  if (layer.kind !== 'video' && layer.kind !== 'text') return { value: 0, animated: false, keyframe: null }
  const value = layer.transform[prop]
  if (typeof value === 'number') return { value, animated: false, keyframe: null }
  const keyframe = value.find((kf) => Math.abs(kf.t - t) < 0.5 / fps) ?? null
  return { value: valueAt(value, t), animated: true, keyframe }
}

export type EditResult = { readonly ok: true; readonly project: ClipProject } | { readonly ok: false; readonly message: string }

/** Runs an edit and checks the result as the server will; a thrown edit error is a refusal too. */
export function tryEdit(project: ClipProject, update: (project: ClipProject) => ClipProject): EditResult {
  let next: ClipProject
  try {
    next = update(project)
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : 'Modifica non valida' }
  }
  if (next === project) return { ok: true, project }
  const checked = projectSchema.safeParse(next)
  return checked.success ? { ok: true, project: next } : { ok: false, message: checked.error.issues[0]?.message ?? 'Modifica non valida' }
}

export function setVisible(project: ClipProject, id: string, visible: Span | null): ClipProject {
  return updateLayer(project, id, (layer) => ({ ...layer, visible }))
}

export function setBorder(project: ClipProject, id: string, border: VideoLayer['border']): ClipProject {
  const layer = project.layers.find((candidate) => candidate.id === id)
  if (layer?.kind !== 'video') return project
  return updateLayer(project, id, (current) => ({ ...(current as VideoLayer), border }))
}

const MOVE_PROPS: readonly TransformProp[] = ['x', 'y']

/**
 * The ◆ button: adds or removes the keyframe at t with the value shown there. A text moves through x and y
 * keyframed at the same times, so either of its position buttons toggles both.
 */
export function toggleKey(project: ClipProject, id: string, prop: TransformProp, t: Seconds): ClipProject {
  const layer = project.layers.find((candidate) => candidate.id === id)
  if (!layer) return project
  const props = layer.kind === 'text' && MOVE_PROPS.includes(prop) ? MOVE_PROPS : [prop]
  return props.reduce(
    (next, current) => toggleKeyframe(next, id, current, t, propertyAt(layer, current, t, project.source.fps).value),
    project,
  )
}

/** The first `prefix-N` id the project does not use yet. */
function freshId(project: ClipProject, prefix: string): string {
  const taken = new Set(project.layers.map((layer) => layer.id))
  let n = 1
  while (taken.has(`${prefix}-${n}`)) n += 1
  return `${prefix}-${n}`
}

export interface Added {
  readonly project: ClipProject
  readonly id: string
}

/** Where a new text lands: the hook band, clear of TikTok's top bar. */
const NEW_TEXT_Y = 420
/** A new shape: the full-width bar that splits a stacked layout. */
const NEW_SHAPE: Box = { x: 0, y: 953, width: 1080, height: 14 }

/** A new text on top of the stack, shown from the playhead to the end of the clip. */
export function addText(project: ClipProject, t: Seconds): Added {
  const id = freshId(project, 'text')
  const layer: TextLayer = {
    id,
    name: `Testo ${id.split('-')[1]}`,
    visible: { start: t, end: extentOf(project).end },
    locked: false,
    kind: 'text',
    text: 'Testo',
    style: 'hook',
    upper: true,
    transform: { x: 540, y: NEW_TEXT_Y, scale: 1, rotation: 0, opacity: 1 },
  }
  return { project: addLayer(project, layer), id }
}

/** A new shape on top of the stack, always visible. */
export function addShape(project: ClipProject): Added {
  const id = freshId(project, 'rect')
  const layer: ShapeLayer = { id, name: `Rettangolo ${id.split('-')[1]}`, visible: null, locked: false, kind: 'rect', box: NEW_SHAPE, color: 'yellow' }
  return { project: addLayer(project, layer), id }
}

export function setBox(project: ClipProject, id: string, patch: Partial<Box>): ClipProject {
  const layer = project.layers.find((candidate) => candidate.id === id)
  if (layer?.kind !== 'rect') return project
  return updateLayer(project, id, (current) => ({ ...(current as ShapeLayer), box: { ...(current as ShapeLayer).box, ...patch } }))
}
