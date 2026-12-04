/**
 * «Apri sul picco» (spec M4): the clip opens on its strongest moment, then plays from the top. The
 * cold open is a segment repeating 1.5–3 s of a later one, put first. Pure; all times are VOD seconds.
 */
import { EdlError, withSegments } from './ops.ts'
import { reactionEnd, type RoughInput } from './rough.ts'
import { nextSegmentId } from './segments.ts'
import type { ClipProject, Segment, Span } from './types.ts'

/** Air kept before the reaction starts and after its last word. */
const BREATH_SECONDS = 0.3
/** Shortest cold open that still reads as a moment. */
const MIN_SECONDS = 1.5
/** Longest one: past this the viewer is watching the clip twice. */
const MAX_SECONDS = 3
const EPSILON = 1e-6

const round3 = (value: number): number => Math.round(value * 1000) / 1000
const inside = (span: Span, shot: Span): boolean => span.start >= shot.start - EPSILON && span.end <= shot.end + EPSILON

/** The cold open of the edit: a first segment that a later one shows again; null when there is none. */
export function coldOpenOf(project: ClipProject): Span | null {
  const [first, ...rest] = project.segments
  if (!first || !rest.some((segment) => inside(first.source, segment.source))) return null
  return first.source
}

/** Where the clip proper starts on the output (the cold open's length, 0 without one) and the spans it shows. */
export interface BodyTimeline {
  readonly open: number
  readonly body: readonly Span[]
}

export function bodyTimeline(project: ClipProject): BodyTimeline {
  const cold = coldOpenOf(project)
  return { open: cold ? cold.end - cold.start : 0, body: bodyOf(project).map((segment) => segment.source) }
}

/** The segments without the cold open. */
const bodyOf = (project: ClipProject): readonly Segment[] => (coldOpenOf(project) ? project.segments.slice(1) : project.segments)

/**
 * The moment to open on: the reaction (or the chat peak) from a breath before it to a breath after
 * what is shouted, 1.5–3 s, inside the shot that shows it. Null when the edit cuts that moment out.
 */
export function proposeColdOpen(project: ClipProject, input: RoughInput): Span | null {
  const at = input.reactionAt ?? input.peakAt
  const shot = bodyOf(project).find((segment) => at >= segment.source.start && at < segment.source.end)?.source
  if (!shot || shot.end - shot.start < MIN_SECONDS) return null
  const start = at - BREATH_SECONDS
  const spoken = reactionEnd(input.map.words, at) + BREATH_SECONDS
  const end = Math.min(Math.max(spoken, start + MIN_SECONDS), start + MAX_SECONDS, shot.end)
  return { start: round3(Math.max(shot.start, Math.min(start, end - MIN_SECONDS))), end: round3(end) }
}

/** The edit opening on `span`, replacing any cold open already there. Throws EdlError when the clip never shows it. */
export function withColdOpen(project: ClipProject, span: Span): ClipProject {
  const body = bodyOf(project)
  if (!body.some((segment) => inside(span, segment.source))) throw new EdlError('A cold open must repeat a moment the clip shows')
  return withSegments(project, [{ id: nextSegmentId(body), source: span }, ...body])
}

/** The edit without its cold open; the same project when it has none. */
export function withoutColdOpen(project: ClipProject): ClipProject {
  return coldOpenOf(project) ? withSegments(project, project.segments.slice(1)) : project
}
