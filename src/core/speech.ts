/**
 * What is said in a clip and where the air is (spec M2): pure analysis over whisper words and a
 * 50 ms RMS level series of the same audio. All times are seconds on the source file's clock.
 * Nothing here cuts anything: M3 («Sgrossa») turns the map into a proposal.
 */
import type { Span } from './cuts.ts'
import type { Word } from './subtitles.ts'

/** One RMS reading: time and level in dBFS. */
export interface Level {
  readonly t: number
  readonly db: number
}

export type WordKind = 'word' | 'filler' | 'repeat'

export interface SpeechWord extends Word {
  readonly kind: WordKind
}

export interface SpeechMap {
  /** Words re-timed off the silences whisper stretched them over; none is ever dropped. */
  readonly words: readonly SpeechWord[]
  /** Silences long enough to cut. */
  readonly pauses: readonly Span[]
  /** Where each sentence starts: after punctuation or after a long pause. */
  readonly sentenceStarts: readonly number[]
}

export interface SpeechOptions {
  readonly fillers: readonly string[]
  /** A silence at least this long is a pause worth cutting. */
  readonly minPauseSeconds: number
  /** A gap at least this long between words starts a new sentence. */
  readonly sentencePauseSeconds: number
  /** The same word said again within this gap is a restart, not emphasis. */
  readonly repeatGapSeconds: number
}

export interface QuietOptions {
  /** Quiet means this far below the clip's median level: game audio under the voice is not silence. */
  readonly belowMedianDb: number
  readonly minSeconds: number
}

export const DEFAULT_FILLERS: readonly string[] = [
  'ehm', 'eh', 'ehh', 'uhm', 'um', 'umm', 'uh', 'mm', 'mmm', 'hmm', 'cioè', 'tipo', 'praticamente', 'insomma', 'boh',
]
export const DEFAULT_SPEECH_OPTIONS: SpeechOptions = {
  fillers: DEFAULT_FILLERS,
  minPauseSeconds: 0.35,
  sentencePauseSeconds: 0.6,
  repeatGapSeconds: 0.5,
}
export const DEFAULT_QUIET_OPTIONS: QuietOptions = { belowMedianDb: 12, minSeconds: 0.2 }

/** Level recorded for digital silence (`-inf`). */
const FLOOR_DB = -120
const LEVEL_STEP_SECONDS = 0.05
const EPSILON = 1e-9
/** A re-timed word keeps at least this much, so a sliver whisper heard stays a word. */
const MIN_WORD_SECONDS = 0.1
/** Three or more of the same word in a row is emphasis («wait wait wait»), not a restart. */
const EMPHASIS_RUN = 3
const SENTENCE_END = /[.!?…]$/
/** The reaction is looked for this long before the chat peak (chat reacts late) and this long after. */
const REACTION_BEFORE_SECONDS = 8
const REACTION_AFTER_SECONDS = 2
/** Loudness is averaged over this many readings (200 ms), so a single spike does not win. */
const REACTION_SMOOTHING = 4

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** Reads `astats` + `ametadata=print` output: `pts_time:` lines followed by `RMS_level=` lines. */
export function parseLevels(text: string): Level[] {
  const levels: Level[] = []
  let at: number | null = null
  for (const line of text.split('\n')) {
    const time = /pts_time:(-?[\d.]+)/.exec(line)
    if (time) at = Number(time[1])
    const level = /RMS_level=(\S+)/.exec(line)
    if (level && at !== null) {
      const db = Number.parseFloat(level[1] as string)
      levels.push({ t: round3(at), db: Number.isFinite(db) ? round3(db) : FLOOR_DB })
      at = null
    }
  }
  return levels
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? FLOOR_DB
}

/** Runs of readings well below the clip's median, long enough to matter. */
export function quietSpans(levels: readonly Level[], options: QuietOptions = DEFAULT_QUIET_OPTIONS): Span[] {
  const threshold = median(levels.map((l) => l.db)) - options.belowMedianDb
  const endOf = (i: number): number => levels[i + 1]?.t ?? (levels[i] as Level).t + LEVEL_STEP_SECONDS
  const spans: Span[] = []
  let runStart: number | null = null
  levels.forEach((level, i) => {
    const quiet = level.db < threshold
    if (quiet && runStart === null) runStart = level.t
    if (runStart === null || (quiet && i < levels.length - 1)) return
    const end = quiet ? endOf(i) : level.t
    if (end - runStart >= options.minSeconds - EPSILON) spans.push({ start: round3(runStart), end: round3(end) })
    runStart = null
  })
  return spans
}

const normalize = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

/** The parts of [start, end] no quiet span covers. */
function uncovered(start: number, end: number, quiet: readonly Span[]): Span[] {
  const pieces: Span[] = []
  let at = start
  for (const q of [...quiet].sort((a, b) => a.start - b.start)) {
    if (q.end <= at || q.start >= end) continue
    if (q.start > at) pieces.push({ start: at, end: q.start })
    at = Math.max(at, q.end)
  }
  if (at < end) pieces.push({ start: at, end })
  return pieces
}

/**
 * The word re-timed to its longest voiced piece (later on a tie), at least MIN_WORD_SECONDS long.
 * A word with no voiced piece keeps whisper's timing: the level reading can be wrong, the text is kept.
 */
function voiced(word: Word, quiet: readonly Span[]): Word {
  const pieces = uncovered(word.start, word.end, quiet)
  const longest = pieces.reduce<Span | null>((top, p) => (top === null || p.end - p.start >= top.end - top.start ? p : top), null)
  if (longest === null || (longest.start === word.start && longest.end === word.end)) return word
  const start = Math.max(word.start, Math.min(longest.start, longest.end - MIN_WORD_SECONDS))
  return { ...word, start: round3(start), end: round3(longest.end) }
}

/** Length of the run of the same word (quick succession) that word i belongs to. */
function runLength(texts: readonly string[], words: readonly Word[], i: number, gap: number): number {
  const linked = (a: number): boolean => texts[a] === texts[a + 1] && (words[a + 1] as Word).start - (words[a] as Word).end <= gap
  let first = i
  while (first > 0 && linked(first - 1)) first -= 1
  let last = i
  while (last < words.length - 1 && linked(last)) last += 1
  return last - first + 1
}

function kindOf(words: readonly Word[], texts: readonly string[], i: number, options: SpeechOptions, fillers: ReadonlySet<string>): WordKind {
  const text = texts[i] as string
  if (fillers.has(text)) return 'filler'
  const next = words[i + 1]
  const restarts = next !== undefined && texts[i + 1] === text && next.start - (words[i] as Word).end <= options.repeatGapSeconds
  return restarts && runLength(texts, words, i, options.repeatGapSeconds) < EMPHASIS_RUN ? 'repeat' : 'word'
}

function sentenceStartsOf(words: readonly Word[], sentencePause: number): number[] {
  return words
    .filter((word, i) => {
      const previous = words[i - 1]
      return previous === undefined || SENTENCE_END.test(previous.text) || word.start - previous.end >= sentencePause
    })
    .map((word) => word.start)
}

/** Words, fillers, restarts, pauses and sentence starts of one clip's speech. */
export function speechMap(words: readonly Word[], quiet: readonly Span[], options: SpeechOptions = DEFAULT_SPEECH_OPTIONS): SpeechMap {
  const kept = words.map((word) => voiced(word, quiet))
  const texts = kept.map((word) => normalize(word.text))
  const fillers = new Set(options.fillers.map(normalize))
  return {
    words: kept.map((word, i) => ({ ...word, kind: kindOf(kept, texts, i, options, fillers) })),
    pauses: quiet.filter((q) => q.end - q.start >= options.minPauseSeconds - EPSILON),
    sentenceStarts: sentenceStartsOf(kept, options.sentencePauseSeconds),
  }
}

/** Start of the loudest 200 ms shortly before the chat peak: the streamer's actual reaction. */
export function reactionAt(levels: readonly Level[], peakAt: number): number | null {
  const near = levels.filter((l) => l.t >= peakAt - REACTION_BEFORE_SECONDS && l.t <= peakAt + REACTION_AFTER_SECONDS)
  const scored = near.map((level, i) => {
    const window = near.slice(i, i + REACTION_SMOOTHING)
    return { t: level.t, db: window.reduce((sum, l) => sum + l.db, 0) / window.length }
  })
  const best = scored.reduce<{ t: number; db: number } | null>((top, s) => (top === null || s.db > top.db ? s : top), null)
  return best?.t ?? null
}
