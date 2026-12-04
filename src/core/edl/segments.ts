/**
 * The edit as a list of segments (EDL v2, spec M1): helpers that read it, and the v1 → v2 upgrade.
 * Pure, no Node imports; the schema, the ops and the compilers all build on these.
 */
import { keptSpans } from '../cuts.ts'
import type { ClipProject, Segment, Span } from './types.ts'

type WithSegments = Pick<ClipProject, 'segments'>

/** Earliest to latest VOD moment any segment shows. */
export function extentOf({ segments }: WithSegments): Span {
  return {
    start: Math.min(...segments.map((s) => s.source.start)),
    end: Math.max(...segments.map((s) => s.source.end)),
  }
}

/** True when the segments play forward without overlaps: what a range with cuts could describe. */
export const isChronological = ({ segments }: WithSegments): boolean =>
  segments.every((s, i) => i === 0 || s.source.start >= (segments[i - 1] as Segment).source.end)

/** The parts of the extent no segment shows, sorted. For a chronological edit these are the old cuts. */
export function gapsOf(project: WithSegments): Span[] {
  const sorted = project.segments.map((s) => s.source).sort((a, b) => a.start - b.start)
  const gaps: Span[] = []
  let reached = sorted[0]?.end ?? 0
  for (const span of sorted.slice(1)) {
    if (span.start > reached) gaps.push({ start: reached, end: span.start })
    reached = Math.max(reached, span.end)
  }
  return gaps
}

/** The kept parts of a v1 range with cuts as segments s1…sn. */
export const segmentsFromCuts = (range: Span, cuts: readonly Span[]): Segment[] =>
  keptSpans(range.start, range.end, cuts).map((source, i) => ({ id: `s${i + 1}`, source }))

/** An id no segment uses yet: s<n> past the highest one. */
export function nextSegmentId(segments: readonly Segment[]): string {
  const numbers = segments.map((s) => /^s(\d+)$/.exec(s.id)?.[1]).map((n) => (n === undefined ? 0 : Number(n)))
  return `s${Math.max(0, ...numbers) + 1}`
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isSpan = (value: unknown): value is Span => isRecord(value) && typeof value.start === 'number' && typeof value.end === 'number'

/**
 * A stored v1 project (range + cuts) as v2, same render; anything else is returned as is, for the
 * schema to accept or refuse. Malformed v1 fields are left in place so the schema reports them.
 */
export function upgradeProject(input: unknown): unknown {
  if (!isRecord(input) || input.version !== 1) return input
  const { range, cuts, ...rest } = input
  if (!isSpan(range) || !Array.isArray(cuts) || !cuts.every(isSpan)) return input
  const segments = segmentsFromCuts(range, cuts)
  if (segments.length === 0 || !Array.isArray(rest.blades)) return { ...rest, version: 2, segments }
  // A blade inside a cut at the range edge now lies outside the clip: v1 allowed it, v2 does not.
  const { start, end } = extentOf({ segments })
  const blades = rest.blades.filter((t) => typeof t !== 'number' || (t > start && t < end))
  return { ...rest, version: 2, segments, blades }
}
