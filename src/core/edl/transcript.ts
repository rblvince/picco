/**
 * Editing from the transcript (spec M7): the words of the edit as it plays, a sentence moved by its
 * span, ripple trim of one segment edge and snapping to word edges. Pure; all times are VOD seconds.
 */
import { MIN_KEPT_SECONDS } from '../cuts.ts'
import type { SpeechMap, SpeechWord } from '../speech.ts'
import { coldOpenOf } from './cold-open.ts'
import { EdlError, withSegments } from './ops.ts'
import { MIN_CLIP_SECONDS } from './schema.ts'
import { isChronological, nextSegmentId } from './segments.ts'
import type { ClipProject, Segment, Span } from './types.ts'

const EPSILON = 1e-3

/** One word of the source transcript; `index` is its place in the speech map, stable across edits. */
export interface TranscriptWord extends SpeechWord {
  readonly index: number
}

/** A sentence as the edit plays it; its span runs to the next sentence, so the spans tile the segment. */
export interface TranscriptSentence {
  readonly span: Span
  readonly words: readonly TranscriptWord[]
}

/** The words one segment plays. */
export interface TranscriptLine {
  /** Index of the segment in play order. */
  readonly segment: number
  readonly id: string
  readonly sentences: readonly TranscriptSentence[]
}

const inside = (t: number, span: Span): boolean => t >= span.start && t < span.end
const midpoint = (word: SpeechWord): number => (word.start + word.end) / 2
const startsSentence = (starts: readonly number[], word: SpeechWord): boolean => starts.some((s) => Math.abs(s - word.start) < EPSILON)

function sentencesOf(span: Span, words: readonly TranscriptWord[], starts: readonly number[]): TranscriptSentence[] {
  const groups = words.reduce<TranscriptWord[][]>((acc, word, i) => {
    if (i === 0 || startsSentence(starts, word)) return [...acc, [word]]
    const last = acc[acc.length - 1] ?? []
    return [...acc.slice(0, -1), [...last, word]]
  }, [])
  return groups.map((group, i) => ({
    span: {
      start: i === 0 ? span.start : (group[0]?.start ?? span.start),
      end: groups[i + 1]?.[0]?.start ?? span.end,
    },
    words: group,
  }))
}

/** The transcript of the edit, one line per segment in play order; words the edit cuts are left out. */
export function transcriptLines(project: ClipProject, map: Pick<SpeechMap, 'words' | 'sentenceStarts'>): TranscriptLine[] {
  const indexed = map.words.map((word, index): TranscriptWord => ({ ...word, index }))
  return project.segments.map((segment, i) => {
    const words = indexed.filter((word) => inside(midpoint(word), segment.source))
    return { segment: i, id: segment.id, sentences: sentencesOf(segment.source, words, map.sentenceStarts) }
  })
}

const touches = (a: number, b: number): boolean => Math.abs(a - b) < EPSILON

/** What plays, in order, with contiguous segments joined: two edits that sound the same compare equal. */
function playback(segments: readonly Segment[]): Span[] {
  return segments.reduce<Span[]>((spans, { source }) => {
    const last = spans[spans.length - 1]
    if (last && touches(last.end, source.start)) return [...spans.slice(0, -1), { start: last.start, end: source.end }]
    return [...spans, { start: source.start, end: source.end }]
  }, [])
}

const samePlayback = (a: readonly Segment[], b: readonly Segment[]): boolean => {
  const left = playback(a)
  const right = playback(b)
  return left.length === right.length && left.every((span, i) => touches(span.start, right[i]?.start ?? Number.NaN) && touches(span.end, right[i]?.end ?? Number.NaN))
}

const longEnough = (piece: Segment): boolean => piece.source.end - piece.source.start >= MIN_KEPT_SECONDS
const holds = (source: Span, span: Span): boolean => span.start >= source.start - EPSILON && span.end <= source.end + EPSILON

/** The segment that shows `span`: `from` when given, else the first one, skipping a cold open a later segment repeats. */
function hostOf(project: ClipProject, span: Span, from: number | undefined): number {
  const { segments } = project
  if (from !== undefined) return segments[from] && holds((segments[from] as Segment).source, span) ? from : -1
  const skip = coldOpenOf(project) !== null && segments.slice(1).some(({ source }) => holds(source, span)) ? 1 : 0
  return segments.findIndex(({ source }, i) => i >= skip && holds(source, span))
}

/**
 * The edit with `span` lifted out of segment `from` (found when omitted) and played before segment `to` (play
 * order; `segments.length` for the end). The cold open stays first. Throws EdlError on a span that segment does
 * not show or a place outside the clip; the same project when the clip would play the same.
 */
export function moveSpan(project: ClipProject, span: Span, to: number, from?: number): ClipProject {
  const { segments } = project
  if (!Number.isInteger(to) || to < 0 || to > segments.length) throw new EdlError(`No place ${to} in a clip of ${segments.length} segments`)
  const host = hostOf(project, span, from)
  if (host < 0) throw new EdlError('A moved sentence must lie inside one segment')
  if (coldOpenOf(project) !== null && (host === 0 || to === 0)) throw new EdlError('The cold open stays first: move the sentences after it')
  const shot = segments[host] as Segment
  const moved: Segment = { id: nextSegmentId(segments), source: { start: span.start, end: span.end } }
  const pieces = [
    { ...shot, source: { start: shot.source.start, end: span.start } },
    { id: nextSegmentId([...segments, moved]), source: { start: span.end, end: shot.source.end } },
  ].filter(longEnough)
  const next = segments.flatMap((segment, i) => [...(i === to ? [moved] : []), ...(i === host ? pieces : [segment])])
  const placed = to === segments.length ? [...next, moved] : next
  if (samePlayback(placed, segments)) return project
  return withSegments(project, placed)
}

/** Segment `index` with its neighbouring stretches `first` then `second` played the other way round. Throws EdlError otherwise. */
export function swapSpans(project: ClipProject, index: number, first: Span, second: Span): ClipProject {
  const shot = project.segments[index]
  if (!shot || !touches(first.end, second.start) || !holds(shot.source, { start: first.start, end: second.end })) {
    throw new EdlError('Only two neighbouring stretches of one segment swap')
  }
  const ids = [...project.segments]
  const fresh = (source: Span): Segment => {
    const piece = { id: nextSegmentId(ids), source }
    ids.push(piece)
    return piece
  }
  const before = { ...shot, source: { start: shot.source.start, end: first.start } }
  const swapped = [before, fresh({ ...second }), fresh({ ...first }), fresh({ start: second.end, end: shot.source.end })]
  const kept = longEnough(before) ? swapped : [{ ...(swapped[1] as Segment), id: shot.id }, ...swapped.slice(2)]
  return withSegments(project, [...project.segments.slice(0, index), ...kept.filter(longEnough), ...project.segments.slice(index + 1)])
}

export type Edge = 'start' | 'end'

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

/** How far an edge may move: the source, and in a chronological edit the neighbouring segments. */
function edgeLimits(project: ClipProject, index: number): Span {
  const { source } = project
  if (!isChronological(project)) return { start: source.start, end: source.end }
  return {
    start: project.segments[index - 1]?.source.end ?? source.start,
    end: project.segments[index + 1]?.source.start ?? source.end,
  }
}

const playedSeconds = (segments: readonly Segment[]): number => segments.reduce((sum, s) => sum + s.source.end - s.source.start, 0)

/**
 * Ripple trim: moves one edge of segment `index` (play order) to `t`; what follows closes up behind it.
 * Unchanged when the segment would vanish, the clip get too short, or there is no such segment.
 */
export function rippleTrim(project: ClipProject, index: number, edge: Edge, t: number): ClipProject {
  const segment = project.segments[index]
  if (!segment || !Number.isFinite(t)) return project
  const limits = edgeLimits(project, index)
  const at = clamp(t, limits.start, limits.end)
  const source = edge === 'start' ? { start: at, end: segment.source.end } : { start: segment.source.start, end: at }
  if (source.end - source.start < MIN_KEPT_SECONDS) return project
  const segments = project.segments.map((s, i) => (i === index ? { ...s, source } : s))
  if (playedSeconds(segments) < MIN_CLIP_SECONDS) return project
  return withSegments(project, segments)
}

/** Every word start and end, once, in order: what a dragged edge or a trim may catch. */
export function wordEdges(words: readonly SpeechWord[]): number[] {
  return [...new Set(words.flatMap((word) => [word.start, word.end]))].sort((a, b) => a - b)
}

/** The word edge nearest `t` within `reach` seconds, or `t` itself. */
export function snapToWord(edges: readonly number[], t: number, reach: number): number {
  const nearest = edges.reduce<number | null>((best, edge) => (best === null || Math.abs(edge - t) < Math.abs(best - t) ? edge : best), null)
  return nearest !== null && Math.abs(nearest - t) <= reach ? nearest : t
}
