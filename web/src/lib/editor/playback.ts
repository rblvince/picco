/**
 * Playback of the edited clip on the horizontal proxy (spec §6.2). The proxy covers the whole source,
 * so its time is VOD time minus `source.start`; playback follows the segments in play order, jumping
 * over cuts (and back, for a cold open), and the clock shows output time.
 */
import { spanOffsets } from '../../../../src/core/cuts.ts'
import { keptSpansOf, outputAt } from '../../../../src/core/edl/evaluate.ts'
import type { ClipProject, Span } from '../../../../src/core/edl/types.ts'

/** A jump shorter than this is left to the decoder: seeking every frame would stall playback. */
const SEEK_EPSILON = 0.02

export const vodOf = (project: ClipProject, mediaTime: number): number => project.source.start + mediaTime
export const mediaOf = (project: ClipProject, vod: number): number => vod - project.source.start

/** A stopped source still follows the playhead to the frame (seconds of drift). */
const STILL_DRIFT = 0.02
/** While playing, a looser leash: at most ~4 seeks a second instead of one per painted frame. */
const PLAYING_DRIFT = 0.25

/** True when a paused source video at `current` (media seconds) should seek to `target`. */
export function followsPlayhead(current: number, target: number, rate: number): boolean {
  return Math.abs(current - target) > (rate === 0 ? STILL_DRIFT : PLAYING_DRIFT)
}

/** Where the playhead is: the VOD moment, and which segment shows it (a cold open shows a moment twice). */
export interface Playhead {
  readonly vod: number
  readonly segment: number
}

export type PlaybackStep =
  | { readonly kind: 'play'; readonly segment: number }
  | { readonly kind: 'seek'; readonly vod: number; readonly segment: number }
  | { readonly kind: 'end' }

/** Past a segment's end by less than this, the playhead is still leaving it: on to the next one in play order. */
const ADVANCE_SECONDS = 0.5

/** The step from the segment being played: stay in it, move on to the next one in play order, or end. */
function stepFrom(spans: readonly Span[], vod: number, segment: number): PlaybackStep | null {
  const span = spans[segment]
  if (!span || vod < span.start - ADVANCE_SECONDS || vod >= span.end + ADVANCE_SECONDS) return null
  // A hair before the start is the decoder landing early: seeking again would never settle.
  if (vod < span.end) return { kind: 'play', segment }
  const next = spans[segment + 1]
  if (!next) return { kind: 'end' }
  // A razor split: the next segment picks up where this one ends, so a decoder that overshot plays on.
  const joined = Math.abs(next.start - span.end) <= SEEK_EPSILON && vod < next.end
  if (joined || Math.abs(next.start - vod) <= SEEK_EPSILON) return { kind: 'play', segment: segment + 1 }
  return { kind: 'seek', vod: next.start, segment: segment + 1 }
}

/**
 * The segment showing `vod` when the playhead was moved by VOD time alone: the last one in play order
 * (a cold open repeats a moment the body shows later, and the body is where a scrub means to be);
 * a hair before a segment's start counts only when no segment shows `vod` outright. -1 for none.
 */
export function showingAt(spans: readonly Span[], vod: number): number {
  const strict = spans.findLastIndex((span) => vod >= span.start && vod < span.end)
  return strict >= 0 ? strict : spans.findIndex((span) => vod >= span.start - SEEK_EPSILON && vod < span.end)
}

/** Without a segment: the one showing `vod`, else a jump to the next later one, else the end. */
function stepAnywhere(spans: readonly Span[], vod: number): PlaybackStep {
  const showing = showingAt(spans, vod)
  if (showing >= 0) return { kind: 'play', segment: showing }
  const later = spans.reduce<number>((best, span, i) => (span.start > vod && (best < 0 || span.start < (spans[best] as Span).start) ? i : best), -1)
  return later < 0 ? { kind: 'end' } : { kind: 'seek', vod: (spans[later] as Span).start, segment: later }
}

/**
 * What to do with the playhead at `vod` while playing segment `segment` (when known): keep playing,
 * jump to the next segment in play order (over a cut, or back for a cold open), stop after the last.
 */
export function playbackStep(project: ClipProject, vod: number, segment: number | null = null): PlaybackStep {
  const spans = keptSpansOf(project)
  return (segment === null ? null : stepFrom(spans, vod, segment)) ?? stepAnywhere(spans, vod)
}

/** Seconds of the edited clip at VOD time `vod` in segment `segment` (the showing a scrub lands on when unknown): what the clock shows. */
export function clockAt(project: ClipProject, vod: number, segment: number | null = null): number {
  const spans = keptSpansOf(project)
  const hinted = segment !== null && near(spans[segment], vod) ? segment : showingAt(spans, vod)
  const span = spans[hinted]
  if (!span) return outputAt(spans, vod)
  const offset = spanOffsets(spans)[hinted] as number
  return offset + Math.min(Math.max(vod, span.start), span.end) - span.start
}

const near = (span: Span | undefined, vod: number): boolean =>
  span !== undefined && vod >= span.start - ADVANCE_SECONDS && vod <= span.end + ADVANCE_SECONDS

/** The playhead at an output second, clamped into the clip (the last instant for the very end). */
export function playheadAtOutput(project: ClipProject, output: number): Playhead {
  const spans = keptSpansOf(project)
  const offsets = spanOffsets(spans)
  const index = spans.findIndex((span, i) => output < (offsets[i] as number) + span.end - span.start)
  if (spans.length === 0) return { vod: project.source.start, segment: 0 }
  if (output <= 0) return { vod: (spans[0] as Span).start, segment: 0 }
  if (index < 0) return { vod: (spans[spans.length - 1] as Span).end, segment: spans.length - 1 }
  return { vod: (spans[index] as Span).start + output - (offsets[index] as number), segment: index }
}

/** VOD time for an output second, clamped into the clip (its last instant for the very end). */
export const vodAtOutput = (project: ClipProject, output: number): number => playheadAtOutput(project, output).vod

/** m:ss.d, the editor's clock format. */
export function formatClock(seconds: number): string {
  const tenths = Math.max(0, Math.floor(seconds * 10))
  const minutes = Math.floor(tenths / 600)
  const rest = (tenths % 600) / 10
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`
}

/** The element's volume for the project's audio: muted is 0; a boost above 0 dB cannot go past 1 in the browser. */
export function volumeOf(audio: ClipProject['audio']): number {
  if (audio.muted) return 0
  return Math.min(1, Math.max(0, 10 ** (audio.gainDb / 20)))
}

/**
 * Playing backwards in play order from `vod` in segment `segment` (resolved from `vod` when unknown):
 * `vod` itself inside the segment, the end of the one played before it from its start, null before the clip.
 */
export function reverseLanding(project: ClipProject, vod: number, segment: number | null = null): Playhead | null {
  const spans = keptSpansOf(project)
  const at = segment !== null && near(spans[segment], vod) ? segment : showingAt(spans, vod)
  const span = spans[at]
  if (!span) return landingBefore(spans, vod)
  if (vod >= span.start) return { vod: Math.min(vod, span.end), segment: at }
  const previous = spans[at - 1]
  return previous ? { vod: previous.end, segment: at - 1 } : null
}

/** From a cut no segment shows: the end of the latest segment ending before `vod`, null before the clip. */
function landingBefore(spans: readonly Span[], vod: number): Playhead | null {
  const before = spans.reduce<number>((best, span, i) => (span.end <= vod && (best < 0 || span.end > (spans[best] as Span).end) ? i : best), -1)
  return before < 0 ? null : { vod: (spans[before] as Span).end, segment: before }
}
