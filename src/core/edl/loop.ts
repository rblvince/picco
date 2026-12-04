/**
 * Smart loop (spec M8): the clip ends on a clean stop, a breath after a whole word, so that wrapping back to
 * the first line sounds intended instead of clipped. Pure; times are VOD seconds.
 */
import type { SpeechWord } from '../speech.ts'
import { MIN_CLIP_SECONDS } from './schema.ts'
import { rippleTrim } from './transcript.ts'
import type { ClipProject } from './types.ts'

/** Air kept after the last word: enough for it to land, short enough for the loop to feel seamless. */
export const LOOP_BREATH_SECONDS = 0.12
/** A word followed by less silence than this runs into the next one: not a stop. */
const MIN_STOP_GAP_SECONDS = 0.25
/** The loop tidies the tail: it never takes away more than this when speech goes with it (silence goes freely). */
const MAX_LOOP_TRIM_SECONDS = 3
const EPSILON = 1e-6

const round3 = (value: number): number => Math.round(value * 1000) / 1000
const played = (project: ClipProject): number => project.segments.reduce((sum, { source }) => sum + source.end - source.start, 0)

/**
 * Where the last segment should end for a clean loop: a breath after the last whole word followed by silence.
 * Null when the tail is already tight, nothing is said in it, the stop is more than 3 s of speech back, or the
 * clip would get too short.
 */
export function proposeLoopTail(project: ClipProject, words: readonly SpeechWord[]): number | null {
  const last = project.segments.at(-1)
  if (!last) return null
  const { start, end } = last.source
  const stop = words.findLast((word, i) => {
    if (word.start < start || word.end > end + EPSILON) return false
    const next = words[i + 1]
    return !next || next.start >= end || next.start - word.end >= MIN_STOP_GAP_SECONDS - EPSILON
  })
  if (!stop) return null
  const at = round3(Math.min(stop.end + LOOP_BREATH_SECONDS, end))
  const trim = end - at
  const cutsSpeech = words.some((word) => word.start > stop.end && word.start < end)
  if (trim < EPSILON || (cutsSpeech && trim > MAX_LOOP_TRIM_SECONDS + EPSILON)) return null
  if (played(project) - trim < MIN_CLIP_SECONDS) return null
  return at
}

/** The edit as a loop: its tail tidied when it can be, and marked to loop, in one step. */
export function withLoopTail(project: ClipProject, words: readonly SpeechWord[]): ClipProject {
  const at = proposeLoopTail(project, words)
  const trimmed = at === null ? project : rippleTrim(project, project.segments.length - 1, 'end', at)
  return trimmed.finish.loop ? trimmed : { ...trimmed, finish: { ...trimmed.finish, loop: true } }
}
