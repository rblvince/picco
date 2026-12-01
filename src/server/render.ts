import { randomUUID } from 'node:crypto'
import { copyFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAss, clipWords, groupCues } from '../core/subtitles.ts'
import { ffmpegCutArgs } from '../infra/media.ts'
import type { CommandRunner } from '../infra/process.ts'
import { isSafeSubtitlePath, verticalArgs, type Layout, type Trim } from '../infra/vertical.ts'
import { transcribeClip, type SubtitleTools } from '../infra/whisper.ts'
import { HttpError } from './errors.ts'
import { getRun, runDir, updateClipEdit, type RunClip } from './runs.ts'

export const MIN_CLIP_SECONDS = 5
const EPSILON = 1e-6

export interface RenderRequest {
  readonly layout: Layout | null
  /** New range in VOD seconds; must lie inside the clip's source cut. */
  readonly start: number
  readonly end: number
  /** Burn word-by-word captions transcribed from the source (9:16 layouts only). */
  readonly subtitles?: boolean
}

export interface RenderDeps {
  readonly run: CommandRunner
  readonly ffmpeg: string
  /** Null or missing when whisper.cpp or its model is not installed. */
  readonly subtitles?: SubtitleTools | null
}

function assertRange(clip: RunClip, { start, end }: RenderRequest): void {
  if (start < clip.sourceStart - EPSILON || end > clip.sourceEnd + EPSILON) {
    throw new HttpError(400, `The range must stay inside ${clip.sourceStart}s – ${clip.sourceEnd}s`)
  }
  if (end - start < MIN_CLIP_SECONDS) throw new HttpError(400, `A clip must last at least ${MIN_CLIP_SECONDS}s`)
}

function assertSubtitles(request: RenderRequest, deps: RenderDeps): void {
  if (!request.subtitles) return
  if (!request.layout) throw new HttpError(400, 'Subtitles need a 9:16 layout')
  if (!deps.subtitles) {
    throw new HttpError(503, 'Subtitles unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  }
}

/** Horizontal clips have no separate source yet: keep the original cut before overwriting it. */
async function ensureSource(dir: string, clip: RunClip, file: string): Promise<string> {
  if (clip.sourceFile && clip.sourceFile !== file) return join(dir, clip.sourceFile)
  const source = join(dir, file.replace(/\.mp4$/, '.source.mp4'))
  await copyFile(join(dir, file), source)
  return source
}

/**
 * The ASS script lives in the system temp folder: the ffmpeg filter graph cannot quote arbitrary characters,
 * and the output folder may contain accents or quotes. Checked before minutes of transcription are spent.
 */
function subtitleScriptPath(): string {
  const path = join(tmpdir(), `picco-${randomUUID()}.ass`)
  if (!isSafeSubtitlePath(path)) throw new HttpError(500, `The temp folder "${tmpdir()}" has characters ffmpeg filters cannot carry; set TMPDIR to a plain path`)
  return path
}

const trimOf = (request: RenderRequest, clip: RunClip): Trim => ({
  offset: request.start - clip.sourceStart,
  duration: request.end - request.start,
})

function renderArgs(source: string, request: RenderRequest, clip: RunClip, output: string, ass?: string): string[] {
  const trim = trimOf(request, clip)
  if (request.layout) return verticalArgs(source, request.layout, output, trim, ass)
  const { offset, duration } = trim
  return ffmpegCutArgs(source, { start: offset, end: offset + duration, peakAt: offset, score: clip.score }, output)
}

/** Writes the ASS script for the trimmed range; the transcript of the whole source is cached beside it. */
async function writeSubtitles(
  source: string,
  request: RenderRequest,
  clip: RunClip,
  assPath: string,
  tools: SubtitleTools,
  deps: RenderDeps,
): Promise<void> {
  const words = await transcribeClip(source, source.replace(/\.mp4$/, ''), { ...tools, ffmpeg: deps.ffmpeg, run: deps.run })
  const { offset, duration } = trimOf(request, clip)
  await writeFile(assPath, buildAss(groupCues(clipWords(words, offset, duration)), { durationSeconds: duration }))
}

/** Re-renders one clip from its horizontal source, replacing the final file only on success. */
export async function renderClip(
  root: string,
  id: string,
  rank: number,
  request: RenderRequest,
  deps: RenderDeps,
): Promise<RunClip> {
  const dir = runDir(root, id)
  const clip = (await getRun(root, id)).clips.find((c) => c.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
  if (!clip.file) throw new HttpError(409, `Clip ${rank} was never cut, nothing to render`)
  assertRange(clip, request)
  assertSubtitles(request, deps)

  const source = await ensureSource(dir, clip, clip.file)
  const tmpBase = join(dir, `${clip.file.replace(/\.mp4$/, '')}.render-${randomUUID().slice(0, 8)}`)
  const tmp = `${tmpBase}.mp4`
  const tools = request.subtitles ? deps.subtitles : null
  const ass = tools ? subtitleScriptPath() : undefined
  try {
    if (tools && ass) await writeSubtitles(source, request, clip, ass, tools, deps)
    await deps.run(deps.ffmpeg, renderArgs(source, request, clip, tmp, ass))
    await rename(tmp, join(dir, clip.file))
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  } finally {
    if (ass) await rm(ass, { force: true })
  }
  const subtitles = request.subtitles ?? false
  return updateClipEdit(root, id, rank, { layout: request.layout, start: request.start, end: request.end, subtitles })
}
