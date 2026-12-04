/**
 * The speech of one clip for «Sgrossa» (spec M2/M3): whisper words + a 50 ms RMS level series of
 * the clip's source, both cached next to it, shifted onto the VOD clock the editor works in.
 */
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { parseLevels, quietSpans, reactionAt, speechMap, type SpeechMap } from '../core/speech.ts'
import type { CommandRunner } from '../infra/process.ts'
import { transcribeClip, type SubtitleTools } from '../infra/whisper.ts'
import { HttpError } from './errors.ts'
import { clipOf } from './project-render.ts'
import { ensureSource } from './render.ts'
import { runDir } from './runs.ts'

export interface SpeechDeps {
  readonly run: CommandRunner
  readonly ffmpeg: string
  readonly subtitles?: SubtitleTools | null
  /** Runs the transcription (minutes on a long clip); falls back to `run`. */
  readonly transcribe?: CommandRunner
}

export interface ClipSpeech {
  /** Words, pauses and sentence starts in VOD seconds. */
  readonly map: SpeechMap
  /** The streamer's loudest moment near the chat peak, in VOD seconds; null without audio. */
  readonly reactionAt: number | null
  readonly peakAt: number
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000
const shift = <T extends { start: number; end: number }>(span: T, delta: number): T => ({
  ...span,
  start: round3(span.start + delta),
  end: round3(span.end + delta),
})

/** ffmpeg printing one RMS level per 50 ms (800 samples at 16 kHz) of the source's audio to stdout. */
export function levelsArgs(source: string): string[] {
  const filter = [
    'aresample=16000',
    'asetnsamples=800',
    'astats=metadata=1:reset=1:measure_overall=RMS_level:measure_perchannel=none',
    'ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
  ].join(',')
  return ['-nostdin', '-i', source, '-vn', '-af', filter, '-f', 'null', '-']
}

async function levelsText(source: string, deps: SpeechDeps): Promise<string> {
  const cachePath = source.replace(/\.mp4$/, '.levels.txt')
  const cached = await readFile(cachePath, 'utf8').catch(() => '')
  if (cached.trim() !== '') return cached
  const { stdout } = await deps.run(deps.ffmpeg, levelsArgs(source))
  // Written under a unique temporary name: an interrupted write never passes for the cache, and two
  // requests for the same clip never write the same file.
  const tmp = `${cachePath}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(tmp, stdout)
    await rename(tmp, cachePath)
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  }
  return stdout
}

export async function clipSpeech(root: string, id: string, rank: number, deps: SpeechDeps): Promise<ClipSpeech> {
  const { clip } = await clipOf(root, id, rank)
  if (!deps.subtitles) throw new HttpError(503, 'Speech unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  if (!clip.file) throw new HttpError(409, `Clip ${rank} was never cut, no speech to read`)
  const source = await ensureSource(runDir(root, id), clip, clip.file)
  const tools = { ...deps.subtitles, ffmpeg: deps.ffmpeg, run: deps.transcribe ?? deps.run }
  const [words, text] = await Promise.all([transcribeClip(source, source.replace(/\.mp4$/, ''), tools), levelsText(source, deps)])
  const levels = parseLevels(text)
  const local = speechMap(words, quietSpans(levels))
  const at = clip.sourceStart
  const reaction = reactionAt(levels, clip.peakAt - at)
  return {
    map: {
      words: local.words.map((w) => shift(w, at)),
      pauses: local.pauses.map((p) => shift(p, at)),
      sentenceStarts: local.sentenceStarts.map((t) => round3(t + at)),
    },
    reactionAt: reaction === null ? null : round3(reaction + at),
    peakAt: clip.peakAt,
  }
}
