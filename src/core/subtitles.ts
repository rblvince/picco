import { z } from 'zod'

/** One spoken word, in seconds from the start of the audio it was transcribed from. */
export interface Word {
  readonly text: string
  readonly start: number
  readonly end: number
}

/** A group of words shown on screen together. */
export interface Cue {
  readonly words: readonly Word[]
}

export interface CueOptions {
  readonly maxWords: number
  /** A silence longer than this starts a new cue. */
  readonly maxGapSeconds: number
  /** Maximum characters on one line, spaces included. */
  readonly maxChars: number
}

export const DEFAULT_CUE_OPTIONS: CueOptions = { maxWords: 3, maxGapSeconds: 0.6, maxChars: 22 }

const MS_PER_SECOND = 1000
/** Whisper timestamps are millisecond-precise; rounding keeps float noise out of the output. */
const toMs = (seconds: number): number => Math.round(seconds * MS_PER_SECOND) / MS_PER_SECOND
const NON_SPEECH = /^[[(].*[\])]$/
const SENTENCE_END = /[.!?…]$/

const whisperSchema = z.object({
  transcription: z.array(
    z.object({
      offsets: z.object({ from: z.number().nonnegative(), to: z.number().nonnegative() }),
      text: z.string(),
    }),
  ),
})

/** Reads whisper.cpp `--output-json` produced with one word per segment (`-ml 1 -sow`). */
export function parseWhisperWords(raw: unknown): Word[] {
  const parsed = whisperSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Unexpected transcript format: not whisper.cpp JSON output')
  return parsed.data.transcription
    .map((segment) => ({
      text: segment.text.trim(),
      start: segment.offsets.from / MS_PER_SECOND,
      end: segment.offsets.to / MS_PER_SECOND,
    }))
    .filter((word) => word.text.length > 0 && !NON_SPEECH.test(word.text))
}

/** Words spoken inside [offset, offset + duration], re-timed so the range starts at zero. */
export function clipWords(words: readonly Word[], offset: number, duration: number): Word[] {
  const end = offset + duration
  return words
    .filter((word) => word.end > offset && word.start < end)
    .map((word) => ({
      text: word.text,
      start: toMs(Math.max(word.start, offset) - offset),
      end: toMs(Math.min(word.end, end) - offset),
    }))
}

const lineLength = (words: readonly Word[]): number =>
  words.reduce((sum, word) => sum + word.text.length, 0) + words.length - 1

function startsNewCue(current: readonly Word[], word: Word, options: CueOptions): boolean {
  const last = current.at(-1)
  if (!last) return false
  return (
    current.length >= options.maxWords ||
    word.start - last.end > options.maxGapSeconds ||
    SENTENCE_END.test(last.text) ||
    lineLength([...current, word]) > options.maxChars
  )
}

/** Splits a word stream into short on-screen cues, breaking on pauses, punctuation and length. */
export function groupCues(words: readonly Word[], options: CueOptions = DEFAULT_CUE_OPTIONS): Cue[] {
  const groups = words.reduce<Word[][]>((acc, word) => {
    const current = acc.at(-1)
    if (!current || startsNewCue(current, word, options)) return [...acc, [word]]
    return [...acc.slice(0, -1), [...current, word]]
  }, [])
  return groups.map((group) => ({ words: group }))
}

const CENTISECONDS = 100
const pad2 = (value: number): string => String(value).padStart(2, '0')

export function formatAssTime(seconds: number): string {
  const total = Math.round(Math.max(0, seconds) * CENTISECONDS)
  const cs = total % CENTISECONDS
  const s = Math.floor(total / CENTISECONDS) % 60
  const m = Math.floor(total / (CENTISECONDS * 60)) % 60
  const h = Math.floor(total / (CENTISECONDS * 3600))
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`
}

/** Picco pink (BGR order, as ASS expects) for the word being spoken. */
const HIGHLIGHT_BGR = 'A85CFF'
/** The spoken word pops in at this scale (%) and settles to 100% within POP_MS. */
const POP_SCALE = 118
const POP_MS = 120
const HIGHLIGHT = `{\\c&H${HIGHLIGHT_BGR}&\\fscx${POP_SCALE}\\fscy${POP_SCALE}\\t(0,${POP_MS},\\fscx100\\fscy100)}`

/** Progress bar along the bottom edge of the 1080x1920 frame. */
const FRAME_W = 1080
const FRAME_H = 1920
const BAR_H = 14
const BAR_TOP = FRAME_H - BAR_H

const HEADER = [
  '[Script Info]',
  'ScriptType: v4.00+',
  'PlayResX: 1080',
  'PlayResY: 1920',
  'WrapStyle: 2',
  'ScaledBorderAndShadow: yes',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Caption,Arial Black,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,3,2,60,60,560,1',
  `Style: Bar,Arial,20,&H00${HIGHLIGHT_BGR},&H00${HIGHLIGHT_BGR},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
].join('\n')

/** Transcript text must never become ASS override tags. */
const sanitize = (text: string): string =>
  text.replace(/[\r\n]+/g, ' ').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\\/g, '').toLocaleUpperCase('it-IT')

function cueLines(cue: Cue): string[] {
  const words = cue.words.map((word) => sanitize(word.text))
  return cue.words.map((word, index) => {
    const end = cue.words[index + 1]?.start ?? word.end
    const text = words.map((t, i) => (i === index ? `${HIGHLIGHT}${t}{\\r}` : t)).join(' ')
    return `Dialogue: 0,${formatAssTime(word.start)},${formatAssTime(end)},Caption,,0,0,0,,${text}`
  })
}

export interface AssOptions {
  /** Clip length: when given, a progress bar fills the bottom edge over the whole clip. */
  readonly durationSeconds?: number
}

/** A full-width rectangle revealed left to right by an animated clip. */
function progressBar(durationSeconds: number): string {
  const shape = `m 0 0 l ${FRAME_W} 0 ${FRAME_W} ${BAR_H} 0 ${BAR_H}`
  const tags = `{\\pos(0,${BAR_TOP})\\clip(0,${BAR_TOP},0,${FRAME_H})\\t(\\clip(0,${BAR_TOP},${FRAME_W},${FRAME_H}))\\p1}`
  return `Dialogue: 1,${formatAssTime(0)},${formatAssTime(durationSeconds)},Bar,,0,0,0,,${tags}${shape}`
}

/** An ASS script that shows each cue, popping the word currently spoken, plus an optional progress bar. */
export function buildAss(cues: readonly Cue[], options: AssOptions = {}): string {
  const bar = options.durationSeconds && options.durationSeconds > 0 ? [progressBar(options.durationSeconds)] : []
  return [HEADER, ...bar, ...cues.flatMap(cueLines), ''].join('\n')
}
