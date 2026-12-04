/**
 * Playback of the edited clip on the horizontal proxy (spec §6.2). The proxy covers the whole source,
 * so its time is VOD time minus `source.start`; the cuts are skipped by jumping over them, and the
 * clock shows output time (cuts removed).
 */
import { keptSpansOf, outputAt, outputDuration, vodTimeAt } from '../../../../src/core/edl/evaluate.ts'
import type { ClipProject } from '../../../../src/core/edl/types.ts'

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

export type PlaybackStep = { readonly kind: 'play' } | { readonly kind: 'seek'; readonly vod: number } | { readonly kind: 'end' }

/**
 * What to do with the playhead at `vod`: keep playing inside a kept span, jump to the next one from a
 * cut or from before the range, stop at the end of the range.
 */
export function playbackStep(project: ClipProject, vod: number): PlaybackStep {
  const spans = keptSpansOf(project)
  for (const span of spans) {
    if (vod < span.start - SEEK_EPSILON) return { kind: 'seek', vod: span.start }
    if (vod < span.end) return { kind: 'play' }
  }
  return { kind: 'end' }
}

/** Seconds of the edited clip at VOD time `vod`: what the clock shows. */
export const clockAt = (project: ClipProject, vod: number): number => outputAt(keptSpansOf(project), vod)

/** VOD time for an output second, clamped into the clip (its last instant for the very end). */
export function vodAtOutput(project: ClipProject, output: number): number {
  const spans = keptSpansOf(project)
  const first = spans[0]
  const last = spans[spans.length - 1]
  if (!first || !last) return project.source.start
  if (output <= 0) return first.start
  return vodTimeAt(project, Math.min(output, outputDuration(project))) ?? last.end
}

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

/** Playing backwards: `vod` itself inside a kept span, the end of the previous one from a cut, null before the clip. */
export function reverseLanding(project: ClipProject, vod: number): number | null {
  let landing: number | null = null
  for (const span of keptSpansOf(project)) {
    if (vod < span.start) return landing
    if (vod <= span.end) return vod
    landing = span.end
  }
  return landing
}
