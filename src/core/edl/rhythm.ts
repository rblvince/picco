/**
 * Visual rhythm (spec M5): jump cuts become style. Zoom cuts alternate the framing on every jump, an
 * emphasis punches in on any moment, and the reaction can take the whole frame for a beat.
 * Pure; edit times are VOD seconds, render times output seconds.
 */
import { toOutputTime } from '../cuts.ts'
import { bodyTimeline, coldOpenOf } from './cold-open.ts'
import { EdlError } from './ops.ts'
import { MAX_EMPHASES } from './schema.ts'
import type { Animatable, ClipProject, Layer, Region, Span, VideoLayer } from './types.ts'

/** The tighter framing of a zoom cut: enough to read as a new shot, not enough to soften the picture. */
export const ZOOM_CUT_SCALE = 1.12
/** Setting an emphasis this close to one takes that one off instead. */
export const EMPHASIS_TOLERANCE_SECONDS = 0.1
const JOIN_EPSILON = 1e-3
const OUT_W = 1080
const OUT_H = 1920
export const REACTION_FOCUS_ID = 'reaction-focus'
export const EMPHASIS_CUT_MESSAGE = 'An emphasis must fall on a moment the clip has shown'

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** From `at` output seconds on, the frame holds `zoom` (until the next step). */
export interface ZoomStep {
  readonly at: number
  readonly zoom: number
}

/**
 * The framing changes of the zoom cuts: one per jump; a razor split that skips no time keeps the frame. The
 * cold open seam is not a jump: the renderer starts a new shot there on its own.
 */
export function zoomSteps(project: ClipProject): ZoomStep[] {
  if (!project.finish.zoomCuts) return []
  const seam = coldOpenOf(project) ? 1 : 0
  const steps: ZoomStep[] = []
  let at = 0
  let zoom = 1
  project.segments.forEach((segment, i) => {
    const previous = project.segments[i - 1]
    if (previous && i > seam && Math.abs(segment.source.start - previous.source.end) > JOIN_EPSILON) {
      zoom = zoom === 1 ? ZOOM_CUT_SCALE : 1
      steps.push({ at: round3(at), zoom })
    }
    at += segment.source.end - segment.source.start
  })
  return steps
}

const shows = (project: ClipProject, at: number): boolean => project.segments.some(({ source }) => at >= source.start && at < source.end)

/** The emphasis set within the tolerance of `at`, or undefined. */
export const emphasisNear = (project: ClipProject, at: number): number | undefined =>
  (project.emphases ?? []).find((t) => Math.abs(t - at) <= EMPHASIS_TOLERANCE_SECONDS)

/** The edit with an emphasis on `at`, or without the one already there. Throws EdlError on a cut moment. */
export function withEmphasis(project: ClipProject, at: number): ClipProject {
  const current = project.emphases ?? []
  const near = emphasisNear(project, at)
  if (near !== undefined) return { ...project, emphases: current.filter((t) => t !== near) }
  if (!shows(project, at)) throw new EdlError(EMPHASIS_CUT_MESSAGE)
  if (current.length >= MAX_EMPHASES) throw new EdlError(`A clip takes at most ${MAX_EMPHASES} emphases`)
  return { ...project, emphases: [...current, round3(at)].sort((a, b) => a - b) }
}

/**
 * Output seconds of VOD moment `at` on the clip proper: its first showing after any cold open (never the cold
 * open copy). Null when the edit cuts it out.
 */
export function bodyOutputTime(project: ClipProject, at: number): number | null {
  const { open, body } = bodyTimeline(project)
  const t = toOutputTime(at, body)
  return t === null ? null : round3(t + open)
}

/** Output seconds of each emphasis on the clip proper (see bodyOutputTime); cut ones drop out. */
export function emphasisTimes(project: ClipProject): number[] {
  return (project.emphases ?? []).flatMap((at) => {
    const t = bodyOutputTime(project, at)
    return t === null ? [] : [t]
  })
}

const firstValue = (value: Animatable): number => (typeof value === 'number' ? value : (value[0]?.value ?? 0))

/** Where a zoom should centre on the output: the cam layer when the layout has one, else the game picture, else the frame centre. */
export function focusPoint(project: ClipProject): { readonly x: number; readonly y: number } {
  const videoNamed = (id: string): VideoLayer | undefined =>
    project.layers.find((layer): layer is VideoLayer => layer.kind === 'video' && layer.id === id)
  const subject = videoNamed('cam') ?? videoNamed('game')
  if (!subject) return { x: OUT_W / 2, y: OUT_H / 2 }
  return { x: firstValue(subject.transform.x), y: firstValue(subject.transform.y) }
}

const withoutFocusLayer = (layers: readonly Layer[]): Layer[] => layers.filter((layer) => layer.id !== REACTION_FOCUS_ID)

/** The span the reaction takes the whole frame for; null when the layout never hands it over. */
export function reactionFocusOf(project: ClipProject): Span | null {
  return project.layers.find((layer) => layer.id === REACTION_FOCUS_ID)?.visible ?? null
}

/**
 * Layout per segment: the cam fills the frame while `span` plays (Cinema → Focus → Cinema), under the texts so
 * the hook still reads. Replaces the one already there.
 */
export function withReactionFocus(project: ClipProject, cam: Region, span: Span): ClipProject {
  const layer: VideoLayer = {
    id: REACTION_FOCUS_ID,
    name: 'Reazione',
    visible: { start: round3(span.start), end: round3(span.end) },
    locked: false,
    kind: 'video',
    track: 'V2',
    crop: cam,
    box: { width: OUT_W, height: OUT_H },
    fit: 'cover',
    border: null,
    transform: { x: OUT_W / 2, y: OUT_H / 2, scale: 1, rotation: 0, opacity: 1 },
  }
  const layers = withoutFocusLayer(project.layers)
  const firstText = layers.findIndex((candidate) => candidate.kind === 'text')
  const at = firstText < 0 ? layers.length : firstText
  return { ...project, layers: [...layers.slice(0, at), layer, ...layers.slice(at)] }
}

export function withoutReactionFocus(project: ClipProject): ClipProject {
  return reactionFocusOf(project) ? { ...project, layers: withoutFocusLayer(project.layers) } : project
}
