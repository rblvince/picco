import { z } from 'zod'
import { spanOffsets, type Span } from './cuts.ts'
import { formatAssTime, FRAME_H, FRAME_W, PICCO_YELLOW_BGR, sanitizeAssText } from './ass.ts'
import { EDL_STYLES } from './edl/compileAss.ts'
import { isStrongWord, SIGNATURE_STYLES, signatureLines, type Signature } from './signature.ts'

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

/** At most 3 short words: at the large caption size a longer line would not fit the 1080 px frame. */
export const DEFAULT_CUE_OPTIONS: CueOptions = { maxWords: 3, maxGapSeconds: 0.6, maxChars: 16 }

/**
 * Between two words: two hard spaces. The spoken word sits in a thick yellow block whose border would
 * cover a single space and glue it to its neighbours («SONOPASSIVO»); hard spaces never collapse or wrap.
 */
export const CAPTION_GAP = '\\h\\h'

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

export { formatAssTime }

/** The spoken word pops in at this scale (%) and settles to 100% within POP_MS; strong words pop bigger. */
const POP_SCALE = 118
const STRONG_POP_SCALE = 135
const POP_MS = 120
/** The spoken word turns dark inside a slanted yellow block (a thick yellow outline) and pops. */
const ACTIVE_INK = '120C0D'
const BLOCK_BORDER = 14
const BLOCK_SLANT = -0.12
const highlight = (scale: number, rest: number): string =>
  `{\\c&H${ACTIVE_INK}&\\3c&H${PICCO_YELLOW_BGR}&\\bord${BLOCK_BORDER}\\shad0\\fax${BLOCK_SLANT}\\fscx${scale}\\fscy${scale}\\t(0,${POP_MS},\\fscx${rest}\\fscy${rest})}`

/** A word on an emphasis (spec M6) is a keyword: Picco yellow and larger at rest, the strong pop when spoken. */
const KEYWORD_SCALE = 115
/** An emphasis this close to a word's edges still lands on it. */
const KEYWORD_TOLERANCE_SECONDS = 0.1
const keywordInk = (text: string): string => `{\\c&H${PICCO_YELLOW_BGR}&\\fscx${KEYWORD_SCALE}\\fscy${KEYWORD_SCALE}}${text}{\\r}`
const isKeyword = (word: Word, emphases: readonly number[]): boolean =>
  emphases.some((t) => t >= word.start - KEYWORD_TOLERANCE_SECONDS && t <= word.end + KEYWORD_TOLERANCE_SECONDS)

/** Progress bar along the bottom edge of the 1080x1920 frame. */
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
  'Style: Caption,Barlow Condensed Black,144,&H00FFFFFF,&H00FFFFFF,&H00120C0D,&H80000000,0,-1,0,0,100,100,1,0,1,6,4,2,60,60,470,1',
  `Style: Bar,Arial,20,&H00${PICCO_YELLOW_BGR},&H00${PICCO_YELLOW_BGR},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
  ...SIGNATURE_STYLES,
  ...EDL_STYLES,
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
].join('\n')

function cueLines(cue: Cue, signature: Signature | undefined, emphases: readonly number[], marginV: number): string[] {
  const words = cue.words.map((word) => sanitizeAssText(word.text))
  const keywords = cue.words.map((word) => isKeyword(word, emphases))
  return cue.words.map((word, index) => {
    const end = cue.words[index + 1]?.start ?? word.end
    const strong = keywords[index] || (signature !== undefined && isStrongWord(word, signature.peakSeconds))
    const rest = keywords[index] ? KEYWORD_SCALE : 100
    const shown = (t: string, i: number): string => {
      if (i === index) return `${highlight(strong ? STRONG_POP_SCALE : POP_SCALE, rest)}${t}{\\r}`
      return keywords[i] ? keywordInk(t) : t
    }
    const text = words.map(shown).join(CAPTION_GAP)
    return `Dialogue: 0,${formatAssTime(word.start)},${formatAssTime(end)},Caption,,0,0,${marginV},,${text}`
  })
}

export interface AssOptions {
  /** Clip length: when given, a progress bar fills the bottom edge over the whole clip. */
  readonly durationSeconds?: number
  /** Adds the Picco frame, hook, peak flash and chat meter (needs durationSeconds). */
  readonly signature?: Signature
  /** Editor texts and shapes as ready Dialogue lines (compileAss layerLines). */
  readonly layers?: readonly string[]
  /** Seconds into the edited clip of each emphasis: the words on them become keywords. */
  readonly emphasisSeconds?: readonly number[]
  /** Output y of the captions' baseline, e.g. the bottom of a picture over the chat panel; absent keeps the style's. */
  readonly captionBottom?: number | null
}

/** A full-width rectangle revealed left to right by an animated clip. */
function progressBar(durationSeconds: number): string {
  const shape = `m 0 0 l ${FRAME_W} 0 ${FRAME_W} ${BAR_H} 0 ${BAR_H}`
  const tags = `{\\pos(0,${BAR_TOP})\\clip(0,${BAR_TOP},0,${FRAME_H})\\t(\\clip(0,${BAR_TOP},${FRAME_W},${FRAME_H}))\\p1}`
  return `Dialogue: 1,${formatAssTime(0)},${formatAssTime(durationSeconds)},Bar,,0,0,0,,${tags}${shape}`
}

/** An ASS script that shows each cue, popping the word currently spoken, plus an optional progress bar. */
export function buildAss(cues: readonly Cue[], options: AssOptions = {}): string {
  const duration = options.durationSeconds && options.durationSeconds > 0 ? options.durationSeconds : null
  const bar = duration ? [progressBar(duration)] : []
  const signature = duration ? options.signature : undefined
  const marks = signature && duration ? signatureLines(signature, duration) : []
  const marginV = options.captionBottom ? Math.max(0, Math.round(FRAME_H - options.captionBottom)) : 0
  const captions = cues.flatMap((cue) => cueLines(cue, signature, options.emphasisSeconds ?? [], marginV))
  return [HEADER, ...bar, ...marks, ...(options.layers ?? []), ...captions, ''].join('\n')
}

/** Words spoken inside the kept spans, re-timed on the edited clip where the cut parts no longer exist. */
export function wordsInSpans(words: readonly Word[], spans: readonly Span[]): Word[] {
  const offsets = spanOffsets(spans)
  return spans.flatMap((span, index) =>
    clipWords(words, span.start, span.end - span.start).map((word) => ({
      ...word,
      start: toMs(word.start + (offsets[index] as number)),
      end: toMs(word.end + (offsets[index] as number)),
    })),
  )
}
