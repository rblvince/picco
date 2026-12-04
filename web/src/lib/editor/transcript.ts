/**
 * The transcript panel's edits (spec M7): delete words to cut, move a sentence to reorder, ripple trim
 * at the playhead caught by word edges. Refusals are EdlErrors in Italian, ready for the panel.
 */
import { MIN_CUT_SECONDS, MIN_KEPT_SECONDS } from '../../../../src/core/cuts.ts'
import { coldOpenOf } from '../../../../src/core/edl/cold-open.ts'
import { EdlError, rippleDelete } from '../../../../src/core/edl/ops.ts'
import { moveSpan, rippleTrim, snapToWord, swapSpans, type Edge, type TranscriptLine } from '../../../../src/core/edl/transcript.ts'
import type { ClipProject, Span } from '../../../../src/core/edl/types.ts'
import type { SpeechWord } from '../../../../src/core/speech.ts'

/** How far a trim at the playhead reaches for a word edge. */
export const WORD_SNAP_SECONDS = 0.15

const COLD_OPEN_FIXED = 'L’apertura sul picco non si riordina: la cambi da «Apri sul picco».'
const TOO_SHORT_CUT = `Non taglio: il pezzo scelto è troppo breve (meno di ${MIN_CUT_SECONDS} s) o la clip resterebbe troppo corta.`

/** Selected words, by their index in the speech map: from the first click to the last shift-click. */
export interface WordRange {
  readonly anchor: number
  readonly focus: number
}

export function extendSelection(current: WordRange | null, index: number, extend: boolean): WordRange {
  return extend && current ? { anchor: current.anchor, focus: index } : { anchor: index, focus: index }
}

export function selectedIndexes(range: WordRange | null): number[] {
  if (!range) return []
  const low = Math.min(range.anchor, range.focus)
  const high = Math.max(range.anchor, range.focus)
  return Array.from({ length: high - low + 1 }, (_, i) => low + i)
}

/** The edit without the selected words: one ripple delete from the first word's start to the last one's end. */
export function cutSelection(project: ClipProject, words: readonly SpeechWord[], range: WordRange | null): ClipProject {
  const picked = selectedIndexes(range).flatMap((i) => (words[i] ? [words[i]] : []))
  const first = picked[0]
  const last = picked[picked.length - 1]
  if (!first || !last) throw new EdlError('Selezioni prima le parole da tagliare.')
  const span = { start: first.start, end: last.end }
  const shown = project.segments.filter(({ source }) => source.end > span.start && source.start < span.end)
  if (shown.length === 0) throw new EdlError('Quelle parole sono già tagliate.')
  // In a reordered edit one VOD stretch across pieces would take unselected words with it.
  if (!shown.some(({ source }) => span.start >= source.start && span.end <= source.end)) throw new EdlError('Selezioni parole di un solo pezzo.')
  const next = rippleDelete(project, span)
  if (next === project) throw new EdlError(TOO_SHORT_CUT)
  return next
}

/** The sentence `span` of segment `from` (found when omitted) played before segment `to`; the cold open stays first. */
export function moveSentence(project: ClipProject, span: Span, to: number, from?: number): ClipProject {
  if (span.end - span.start < MIN_KEPT_SECONDS) throw new EdlError('La frase è troppo breve per spostarla da sola.')
  const cold = coldOpenOf(project) !== null
  if (cold && to <= 0) throw new EdlError('L’apertura sul picco resta in testa: sposti la frase dopo di essa.')
  if (cold && project.segments[0] && span.start >= project.segments[0].source.start && span.end <= project.segments[0].source.end) {
    const shownLater = project.segments.slice(1).some(({ source }) => span.start >= source.start && span.end <= source.end)
    if (from === 0 || !shownLater) throw new EdlError(COLD_OPEN_FIXED)
  }
  try {
    return moveSpan(project, span, to, from)
  } catch (error: unknown) {
    if (error instanceof EdlError) throw new EdlError('Una frase si sposta solo dentro un pezzo della clip.')
    throw error
  }
}

/**
 * One place up or down: inside its shot a sentence swaps with its neighbour; the first (or last) one of a shot
 * jumps over the neighbouring segment.
 */
export function nudgeSentence(project: ClipProject, line: TranscriptLine, sentence: number, direction: -1 | 1): ClipProject {
  const span = line.sentences[sentence]?.span
  if (!span) return project
  const neighbour = line.sentences[sentence + direction]?.span
  if (neighbour) {
    const [first, second] = direction < 0 ? [neighbour, span] : [span, neighbour]
    if (line.segment === 0 && coldOpenOf(project) !== null) throw new EdlError(COLD_OPEN_FIXED)
    return swapSpans(project, line.segment, first, second)
  }
  const to = direction < 0 ? line.segment - 1 : line.segment + 2
  if (to < 0) throw new EdlError('La frase è già in testa alla clip.')
  if (to > project.segments.length) throw new EdlError('La frase è già in fondo alla clip.')
  return moveSentence(project, span, to, line.segment)
}

/** Where the playhead is: its VOD time and, when known, the segment playing it. */
export interface PlayheadAt {
  readonly vod: number
  readonly segment: number | null
}

/** Q/W: ripple trim of the playing segment's start or end to the playhead, caught by a word edge nearby. */
export function trimAtPlayhead(project: ClipProject, at: PlayheadAt, edge: Edge, edges: readonly number[]): ClipProject {
  const index = at.segment ?? project.segments.findIndex(({ source }) => at.vod >= source.start && at.vod < source.end)
  if (index < 0 || !project.segments[index]) return project
  return rippleTrim(project, index, edge, snapToWord(edges, at.vod, WORD_SNAP_SECONDS))
}
