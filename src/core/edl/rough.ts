/**
 * «Sgrossa» (spec M3): a first cut proposed from the clip's speech. Pure: the proposal is a list of
 * cuts the editor shows as a diff, and applying the chosen ones is a single undoable edit.
 * All times are VOD seconds.
 */
import { keptSpans, spansDuration } from '../cuts.ts'
import type { SpeechMap, SpeechWord } from '../speech.ts'
import { withSegments } from './ops.ts'
import { extentOf, gapsOf, isChronological, segmentsFromCuts } from './segments.ts'
import type { ClipProject, Span } from './types.ts'

export const ROUGH_REASONS = ['head', 'tail', 'pause', 'filler'] as const
export type RoughReason = (typeof ROUGH_REASONS)[number]

export interface RoughCut {
  readonly reason: RoughReason
  readonly span: Span
}

export interface RoughProposal {
  /** In time order. */
  readonly cuts: readonly RoughCut[]
  /** Seconds the clip would last with every proposed cut applied. */
  readonly duration: number
}

export interface RoughInput {
  /** Speech of the clip, already on the VOD clock. */
  readonly map: SpeechMap
  /** The streamer's reaction heard in the audio, or null. */
  readonly reactionAt: number | null
  /** Chat peak: the fallback when no reaction was heard. */
  readonly peakAt: number
}

/** What «Sgrossa» has learned from the user's choices (spec M8); the defaults until enough are on record. */
export interface RoughTuning {
  /** Shortest pause, words taken out and before the breaths, worth proposing a cut for. */
  readonly minPause: number
  /**
   * Kinds of cut the user almost always turns off: still proposed (so a change of habit is heard), but turned
   * off from the start.
   */
  readonly offByDefault: readonly RoughReason[]
  /** How many choices the tuning was learned from. */
  readonly samples: number
}

/** Shortest clip worth opening on a later sentence for (TikTok's floor). */
const TARGET_MIN_SECONDS = 15
/** Air kept after the reaction's last word, so the moment lands. */
const TAIL_SECONDS = 0.5
/** Air kept next to every cut that touches speech. */
const BREATH_SECONDS = 0.08
/** Words closer than this to the one before still belong to the reaction. */
const UTTERANCE_GAP_SECONDS = 0.6
/** Whisper may stamp the shout this long after the loudest moment; it still opens the reaction. */
const REACTION_LEAD_SECONDS = 0.4
/** The reaction never runs on past this. */
const MAX_REACTION_SECONDS = 3
/** A pause piece shorter than this between words is left alone. */
const MIN_PAUSE_SECONDS = 0.35
const EPSILON = 1e-6

export const ROUGH_BREATH_SECONDS = BREATH_SECONDS
export const DEFAULT_ROUGH_TUNING: RoughTuning = { minPause: MIN_PAUSE_SECONDS, offByDefault: [], samples: 0 }

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** End of what the streamer says at the reaction moment; the moment itself when nobody speaks. */
export function reactionEnd(words: readonly SpeechWord[], at: number): number {
  const first = words.findIndex((w) => w.end > at && w.start <= at + REACTION_LEAD_SECONDS)
  if (first < 0) return at
  let end = (words[first] as SpeechWord).end
  for (const word of words.slice(first + 1)) {
    if (word.start - end >= UTTERANCE_GAP_SECONDS || word.start >= at + MAX_REACTION_SECONDS) break
    end = word.end
  }
  return end
}

/** Pauses with the words inside them taken out, long enough to cut, with a breath kept on each side. */
function pauseCuts(map: SpeechMap, minPause: number): Span[] {
  return map.pauses.flatMap((pause) => {
    const words = map.words.filter((w) => w.end > pause.start && w.start < pause.end)
    return keptSpans(pause.start, pause.end, words)
      .filter((piece) => piece.end - piece.start >= minPause - EPSILON)
      .map((piece) => ({ start: round3(piece.start + BREATH_SECONDS), end: round3(piece.end - BREATH_SECONDS) }))
  })
}

const within = (span: Span, from: number, to: number): boolean => span.start >= from - EPSILON && span.end <= to + EPSILON

const keptDuration = (extent: Span, cuts: readonly Span[]): number => spansDuration(keptSpans(extent.start, extent.end, cuts))

/** The proposal for a chronological clip; null for a reordered one, whose edges are not a range. */
export function proposeRoughCut(project: ClipProject, input: RoughInput, tuning: RoughTuning = DEFAULT_ROUGH_TUNING): RoughProposal | null {
  if (!isChronological(project)) return null
  const extent = extentOf(project)
  const gaps = gapsOf(project)
  const reaction = input.reactionAt ?? input.peakAt
  const tailStart = round3(Math.min(reactionEnd(input.map.words, reaction) + TAIL_SECONDS, extent.end))

  const fillers = input.map.words.filter((w) => w.kind === 'filler').map((w): Span => ({ start: w.start, end: w.end }))
  const inner = (from: number): RoughCut[] => [
    ...pauseCuts(input.map, tuning.minPause).map((span) => ({ reason: 'pause' as const, span })),
    ...fillers.map((span) => ({ reason: 'filler' as const, span })),
  ]
    .filter((cut) => within(cut.span, from, tailStart))
    .filter((cut) => !gaps.some((gap) => within(cut.span, gap.start, gap.end)))
  const lasts = (from: number): number => keptDuration({ start: from, end: tailStart }, [...gaps, ...inner(from).map((c) => c.span)])

  const starts = input.map.sentenceStarts
    .filter((t) => t >= extent.start && t < reaction)
    .map((t) => round3(Math.max(t - BREATH_SECONDS, extent.start)))
  const head = [...starts].reverse().find((t) => lasts(t) >= TARGET_MIN_SECONDS - EPSILON) ?? starts[0] ?? extent.start

  const cuts: RoughCut[] = [
    ...(head > extent.start + EPSILON ? [{ reason: 'head' as const, span: { start: extent.start, end: head } }] : []),
    ...inner(head),
    ...(tailStart < extent.end - EPSILON ? [{ reason: 'tail' as const, span: { start: tailStart, end: extent.end } }] : []),
  ].sort((a, b) => a.span.start - b.span.start)
  return { cuts, duration: roughDuration(project, cuts) }
}

/** Seconds the clip would last with the chosen cuts made, on top of the cuts already in it. */
export function roughDuration(project: ClipProject, cuts: readonly RoughCut[]): number {
  return round3(keptDuration(extentOf(project), [...gapsOf(project), ...cuts.map((c) => c.span)]))
}

/** The edit with the chosen cuts made, in one step; the cuts already in it stay. Throws EdlError if too short. */
export function applyRoughCut(project: ClipProject, cuts: readonly RoughCut[]): ClipProject {
  if (cuts.length === 0) return project
  return withSegments(project, segmentsFromCuts(extentOf(project), [...gapsOf(project), ...cuts.map((c) => c.span)]))
}
