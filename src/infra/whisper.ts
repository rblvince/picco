import { randomUUID } from 'node:crypto'
import { readFile, rename, rm } from 'node:fs/promises'
import { parseWhisperWords, type Word } from '../core/subtitles.ts'
import type { CommandRunner } from './process.ts'

const SAMPLE_RATE = '16000'

/** ffmpeg args that extract the 16 kHz mono PCM audio whisper.cpp expects. */
export function extractAudioArgs(inputPath: string, wavPath: string): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', SAMPLE_RATE, '-c:a', 'pcm_s16le', wavPath]
}

export interface WhisperJob {
  readonly model: string
  readonly audio: string
  /** Output path without extension; whisper.cpp appends `.json`. */
  readonly outBase: string
  readonly language?: string
}

/**
 * whisper-cli args: one word per segment with timestamps, as JSON.
 * `-ng` keeps it on the CPU: Metal on Intel integrated GPUs returns garbage transcripts.
 */
export function whisperArgs({ model, audio, outBase, language = 'it' }: WhisperJob): string[] {
  return ['-m', model, '-f', audio, '-l', language, '-ml', '1', '-sow', '-oj', '-of', outBase, '-np', '-ng']
}

export interface TranscribeTools {
  readonly ffmpeg: string
  readonly whisper: string
  readonly model: string
  readonly run: CommandRunner
}

/** The whisper.cpp part of the toolset, configured once at startup. */
export type SubtitleTools = Pick<TranscribeTools, 'whisper' | 'model'>

async function readWords(jsonPath: string): Promise<Word[]> {
  return parseWhisperWords(JSON.parse(await readFile(jsonPath, 'utf8')))
}

/** A cache that cannot be read (missing, truncated, foreign format) is a miss; a broken one is dropped. */
async function readCachedWords(jsonPath: string): Promise<Word[] | null> {
  try {
    return await readWords(jsonPath)
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') await rm(jsonPath, { force: true })
    return null
  }
}

/**
 * Word-level transcript of a source clip, cached as `<base>.words.json` next to it.
 * whisper.cpp writes to a unique temporary name that only replaces the cache once it parses,
 * so a crash or a concurrent run never leaves a half-written transcript; temporaries are always removed.
 */
export async function transcribeClip(sourcePath: string, base: string, tools: TranscribeTools): Promise<Word[]> {
  const cachePath = `${base}.words.json`
  const cached = await readCachedWords(cachePath)
  if (cached) return cached

  const scratch = `${base}.whisper-${randomUUID().slice(0, 8)}`
  const wav = `${scratch}.wav`
  const output = `${scratch}.json`
  try {
    await tools.run(tools.ffmpeg, extractAudioArgs(sourcePath, wav))
    await tools.run(tools.whisper, whisperArgs({ model: tools.model, audio: wav, outBase: scratch }))
    const words = await readWords(output).catch((error: unknown) => {
      throw new Error(`whisper-cli wrote no usable transcript: ${error instanceof Error ? error.message : String(error)}`)
    })
    await rename(output, cachePath)
    return words
  } finally {
    await Promise.all([rm(wav, { force: true }), rm(output, { force: true })])
  }
}
