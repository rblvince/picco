/**
 * Taste measurement: for every clip of a run, comparable features written to `clip-NN.features.json`.
 * Only the analysis, the chat and the untouched horizontal source are read, never `review.json`:
 * the features must not know whether the clip was approved, trimmed or rendered.
 */
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseTwitchDownloaderChat } from '../core/chat-parse.ts'
import {
  chatFeatures,
  contextFeatures,
  mediaFeatures,
  speechFeatures,
  type ChatFeatures,
  type ClipWindow,
  type ContextFeatures,
  type MediaFeatures,
  type SpeechFeatures,
} from '../core/taste/features.ts'
import type { ChatMessage } from '../core/types.ts'
import type { CommandRunner } from '../infra/process.ts'
import { transcribeClip, type SubtitleTools } from '../infra/whisper.ts'
import { HttpError } from './errors.ts'
import { clipName, readAnalysis, runDir, type Analysis } from './runs.ts'

/** Bump when a feature changes meaning, so older files are measured again. */
export const FEATURES_VERSION = 1
const FEATURES_SUFFIX = '.features.json'
/** Hard cuts only: gameplay and facecam motion stay well below this. */
const SCENE_THRESHOLD = '0.3'

export interface ClipFeatureSet {
  readonly chat: ChatFeatures
  readonly context: ContextFeatures
  /** Null when the horizontal source is gone or whisper is not installed. */
  readonly speech: SpeechFeatures | null
  /** Null when the horizontal source is gone. */
  readonly media: MediaFeatures | null
}

export interface FeatureRecord {
  readonly version: number
  readonly measuredAt: string
  readonly features: ClipFeatureSet
}

export interface MeasureTools {
  readonly ffmpeg: string
  /** Runner for the ffmpeg media pass. */
  readonly run: CommandRunner
  /** whisper.cpp; null when it is not installed. */
  readonly subtitles: SubtitleTools | null
  /** Runner for whisper and its audio extraction. */
  readonly transcribe: CommandRunner
}

export interface RunMeasurement {
  readonly measured: number
  readonly skipped: number
  readonly failed: ReadonlyArray<{ readonly rank: number; readonly error: string }>
}

/** One ffmpeg pass that prints loudness, black stretches and hard scene changes on stderr. */
export function mediaArgs(source: string): string[] {
  const video = `blackdetect=d=0.1:pix_th=0.10,select=gt(scene\\,${SCENE_THRESHOLD}),showinfo`
  return ['-hide_banner', '-nostdin', '-i', source, '-vf', video, '-af', 'ebur128', '-f', 'null', '-']
}

export const featuresFile = (rank: number): string => `${clipName(rank)}${FEATURES_SUFFIX}`

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function readChat(dir: string): Promise<readonly ChatMessage[]> {
  const path = join(dir, 'chat.json')
  if (!existsSync(path)) return []
  try {
    return parseTwitchDownloaderChat(JSON.parse(await readFile(path, 'utf8'))).messages
  } catch (error: unknown) {
    throw new Error(`chat.json of this run cannot be read: ${errorMessage(error)}`, { cause: error })
  }
}

interface RunInputs {
  readonly dir: string
  readonly analysis: Analysis
  readonly messages: readonly ChatMessage[]
}

async function loadInputs(root: string, runId: string): Promise<RunInputs> {
  const analysis = await readAnalysis(root, runId)
  const dir = runDir(root, runId)
  return { dir, analysis, messages: await readChat(dir) }
}

async function measureSource(source: string, window: ClipWindow, tools: MeasureTools): Promise<Pick<ClipFeatureSet, 'speech' | 'media'>> {
  if (!existsSync(source)) return { speech: null, media: null }
  const duration = window.end - window.start
  const { stderr } = await tools.run(tools.ffmpeg, mediaArgs(source))
  const media = mediaFeatures(stderr, duration)
  if (!tools.subtitles) return { speech: null, media }
  // Same cache, model and params as the render, so every clip is transcribed the same way.
  const words = await transcribeClip(source, source.replace(/\.mp4$/, ''), { ...tools.subtitles, ffmpeg: tools.ffmpeg, run: tools.transcribe })
  return { speech: speechFeatures(words, { duration, peakAt: window.peakAt - window.start }), media }
}

async function save(dir: string, rank: number, record: FeatureRecord): Promise<void> {
  const path = join(dir, featuresFile(rank))
  const temp = `${path}.tmp`
  try {
    await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`)
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

async function measureWith(inputs: RunInputs, rank: number, tools: MeasureTools, now: () => Date): Promise<FeatureRecord> {
  const clip = inputs.analysis.clips.find((c) => c.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found`)
  // The proposed window from the analysis, never the trimmed one from the review.
  const window: ClipWindow = { start: clip.start, end: clip.end, peakAt: clip.peakAt, score: clip.score }
  const source = join(inputs.dir, `${clipName(rank)}.source.mp4`)
  const features: ClipFeatureSet = {
    chat: chatFeatures(window, inputs.analysis.buckets, inputs.messages),
    context: contextFeatures(window, { vodDuration: inputs.analysis.durationSeconds, streamer: inputs.analysis.streamer }),
    ...(await measureSource(source, window, tools)),
  }
  const record: FeatureRecord = { version: FEATURES_VERSION, measuredAt: now().toISOString(), features }
  await save(inputs.dir, rank, record)
  return record
}

export async function measureClip(root: string, runId: string, rank: number, tools: MeasureTools, now: () => Date): Promise<FeatureRecord> {
  return measureWith(await loadInputs(root, runId), rank, tools, now)
}

const isRecord = (value: unknown): value is FeatureRecord =>
  typeof value === 'object' &&
  value !== null &&
  'version' in value &&
  value.version === FEATURES_VERSION &&
  'measuredAt' in value &&
  typeof value.measuredAt === 'string' &&
  'features' in value &&
  typeof value.features === 'object' &&
  value.features !== null

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/**
 * The saved features of a clip, or null when it was never measured, was measured by another version
 * or the file is corrupt (measuring again repairs it). Any other read error, like EACCES, is thrown.
 */
export async function readFeatureRecord(dir: string, rank: number): Promise<FeatureRecord | null> {
  let text: string
  try {
    text = await readFile(join(dir, featuresFile(rank)), 'utf8')
  } catch (error: unknown) {
    if (isMissing(error)) return null
    throw error
  }
  try {
    const saved: unknown = JSON.parse(text)
    return isRecord(saved) ? saved : null
  } catch {
    return null
  }
}

/** Measures the clips of a run one at a time, skipping those already measured with this version. */
export async function measureRun(root: string, runId: string, tools: MeasureTools, now: () => Date): Promise<RunMeasurement> {
  const inputs = await loadInputs(root, runId)
  let outcome: RunMeasurement = { measured: 0, skipped: 0, failed: [] }
  for (const { rank } of inputs.analysis.clips) {
    if ((await readFeatureRecord(inputs.dir, rank)) !== null) {
      outcome = { ...outcome, skipped: outcome.skipped + 1 }
      continue
    }
    try {
      await measureWith(inputs, rank, tools, now)
      outcome = { ...outcome, measured: outcome.measured + 1 }
    } catch (error: unknown) {
      outcome = { ...outcome, failed: [...outcome.failed, { rank, error: errorMessage(error) }] }
    }
  }
  return outcome
}
