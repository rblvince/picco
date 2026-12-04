import { randomUUID } from 'node:crypto'
import { access, copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keptSpans, shiftSpans, spansDuration, toOutputTime, type Span } from '../core/cuts.ts'
import { heatInSpans, hookText, type Signature } from '../core/signature.ts'
import { buildAss, groupCues, wordsInSpans } from '../core/subtitles.ts'
import { migrateLegacy } from '../core/edl/migrate.ts'
import { ffmpegCutArgs } from '../infra/media.ts'
import type { CommandRunner } from '../infra/process.ts'
import { isSafeSubtitlePath, projectArgs, projectPreviewArgs, type Layout } from '../infra/vertical.ts'
import { transcribeClip, type SubtitleTools } from '../infra/whisper.ts'
import { HttpError } from './errors.ts'
import type { SourceProbe } from './projects.ts'
import { getRun, runDir, updateClipEdit, type RunClip, type RunDetail } from './runs.ts'

export const MIN_CLIP_SECONDS = 5
const EPSILON = 1e-6

export interface RenderRequest {
  readonly layout: Layout | null
  /** New range in VOD seconds; must lie inside the clip's source cut. */
  readonly start: number
  readonly end: number
  /** Burn word-by-word captions transcribed from the source (9:16 layouts only). */
  readonly subtitles?: boolean
  /** Parts to remove from the range, in VOD seconds (9:16 layouts only). */
  readonly cuts?: readonly Span[]
}

export interface RenderDeps {
  readonly run: CommandRunner
  readonly ffmpeg: string
  /** Null or missing when whisper.cpp or its model is not installed. */
  readonly subtitles?: SubtitleTools | null
  /** Runs the transcription (minutes on a long clip); falls back to `run`. */
  readonly transcribe?: CommandRunner
  /** Size and frame rate of a horizontal source: legacy layouts are rendered as migrated editor projects. */
  readonly probe: SourceProbe
}

function assertRange(clip: RunClip, { start, end }: RenderRequest): void {
  if (start < clip.sourceStart - EPSILON || end > clip.sourceEnd + EPSILON) {
    throw new HttpError(400, `The range must stay inside ${clip.sourceStart}s – ${clip.sourceEnd}s`)
  }
  if (end - start < MIN_CLIP_SECONDS) throw new HttpError(400, `A clip must last at least ${MIN_CLIP_SECONDS}s`)
}

const cutsOf = (request: RenderRequest): readonly Span[] => request.cuts ?? []

/** The parts of the range that end up in the render, in VOD seconds. */
const keptOf = (request: RenderRequest): Span[] => keptSpans(request.start, request.end, cutsOf(request))

function assertCuts(request: RenderRequest): void {
  if (cutsOf(request).length === 0) return
  if (!request.layout) throw new HttpError(400, 'Cuts need a 9:16 layout')
  if (spansDuration(keptOf(request)) < MIN_CLIP_SECONDS) {
    throw new HttpError(400, `After the cuts a clip must still last at least ${MIN_CLIP_SECONDS}s`)
  }
}

function assertSubtitles(request: RenderRequest, deps: RenderDeps): void {
  if (!request.subtitles) return
  if (!request.layout) throw new HttpError(400, 'Subtitles need a 9:16 layout')
  if (!deps.subtitles) {
    throw new HttpError(503, 'Subtitles unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  }
}

/** Horizontal clips have no separate source yet: keep the original cut before overwriting it. */
export async function ensureSource(dir: string, clip: RunClip, file: string): Promise<string> {
  if (clip.sourceFile && clip.sourceFile !== file) return join(dir, clip.sourceFile)
  const source = join(dir, file.replace(/\.mp4$/, '.source.mp4'))
  // Copied under a unique temporary name: an interrupted copy never passes for the source, and a
  // render and a speech request racing on the same clip never share the file.
  const tmp = `${source}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await copyFile(join(dir, file), tmp)
    await rename(tmp, source)
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  }
  return source
}

/**
 * The ASS script lives in the system temp folder: the ffmpeg filter graph cannot quote arbitrary characters,
 * and the output folder may contain accents or quotes. Checked before minutes of transcription are spent.
 */
export function subtitleScriptPath(): string {
  const path = join(tmpdir(), `picco-${randomUUID()}.ass`)
  if (!isSafeSubtitlePath(path)) throw new HttpError(500, `The temp folder "${tmpdir()}" has characters ffmpeg filters cannot carry; set TMPDIR to a plain path`)
  return path
}

/** The chat peak in seconds from the start of the edited clip, or null when the trim or a cut left it out. */
const peakInClip = (request: RenderRequest, clip: RunClip): number | null => toOutputTime(clip.peakAt, keptOf(request))

/** The Picco signature rides with the subtitles: both are what a clip needs for TikTok. */
function signatureOf(run: RunDetail, clip: RunClip, request: RenderRequest): Signature {
  return {
    hook: hookText(clip.caption),
    peakSeconds: peakInClip(request, clip),
    heat: heatInSpans(run.buckets, run.bucketSeconds, keptOf(request)),
  }
}

/** The legacy request as an editor project: one compiler for old and new clips (spec §11). */
async function renderArgs(source: string, request: RenderRequest, clip: RunClip, output: string, deps: RenderDeps, ass?: string): Promise<string[]> {
  const { start, end, layout } = request
  if (!layout) {
    const offset = start - clip.sourceStart
    return ffmpegCutArgs(source, { start: offset, end: offset + (end - start), peakAt: offset, score: clip.score }, output)
  }
  const legacy = { start, end, sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd, cuts: cutsOf(request), subtitles: ass !== undefined }
  const project = migrateLegacy(layout, legacy, await deps.probe(source))
  const peak = ass ? (peakInClip(request, clip) ?? undefined) : undefined
  return projectArgs(source, project, output, { subtitlesPath: ass, peakSeconds: peak })
}

/** Writes the ASS script for the trimmed range; the transcript of the whole source is cached beside it. */
async function writeSubtitles(
  source: string,
  request: RenderRequest,
  clip: RunClip,
  assPath: string,
  signature: Signature,
  tools: SubtitleTools,
  deps: RenderDeps,
): Promise<void> {
  const words = await transcribeClip(source, source.replace(/\.mp4$/, ''), { ...tools, ffmpeg: deps.ffmpeg, run: deps.transcribe ?? deps.run })
  const kept = keptOf(request)
  const cues = groupCues(wordsInSpans(words, shiftSpans(kept, -clip.sourceStart)))
  await writeFile(assPath, buildAss(cues, { durationSeconds: spansDuration(kept), signature }))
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
  const run = await getRun(root, id)
  const clip = run.clips.find((c) => c.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
  if (!clip.file) throw new HttpError(409, `Clip ${rank} was never cut, nothing to render`)
  assertRange(clip, request)
  assertSubtitles(request, deps)
  assertCuts(request)

  const source = await ensureSource(dir, clip, clip.file)
  const tmpBase = join(dir, `${clip.file.replace(/\.mp4$/, '')}.render-${randomUUID().slice(0, 8)}`)
  const tmp = `${tmpBase}.mp4`
  const tools = request.subtitles ? deps.subtitles : null
  const ass = tools ? subtitleScriptPath() : undefined
  try {
    if (tools && ass) await writeSubtitles(source, request, clip, ass, signatureOf(run, clip, request), tools, deps)
    await deps.run(deps.ffmpeg, await renderArgs(source, request, clip, tmp, deps, ass))
    await rename(tmp, join(dir, clip.file))
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  } finally {
    if (ass) await rm(ass, { force: true })
  }
  const subtitles = request.subtitles ?? false
  const cuts = [...cutsOf(request)]
  return updateClipEdit(root, id, rank, { layout: request.layout, start: request.start, end: request.end, subtitles, cuts })
}

export interface PreviewRequest {
  readonly layout: Layout
  /** Seconds from the start of the clip's horizontal source. */
  readonly at: number
}

/** Stays clear of the last frames, where a seek past the end would give ffmpeg nothing to decode. */
const PREVIEW_END_MARGIN = 0.5

/** One JPEG frame of the clip in the given layout; the file lives in the temp folder only while it is read. */
export async function previewClip(
  root: string,
  id: string,
  rank: number,
  request: PreviewRequest,
  deps: Pick<RenderDeps, 'run' | 'ffmpeg' | 'probe'>,
): Promise<Buffer> {
  const clip = (await getRun(root, id)).clips.find((c) => c.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
  const sourceName = clip.sourceFile ?? clip.file
  if (!sourceName) throw new HttpError(409, `Clip ${rank} was never cut, nothing to preview`)
  const source = join(runDir(root, id), sourceName)
  await access(source).catch(() => {
    throw new HttpError(409, `The source video of clip ${rank} is missing, nothing to preview`)
  })
  const at = Math.min(request.at, Math.max(0, clip.sourceEnd - clip.sourceStart - PREVIEW_END_MARGIN))
  // the whole source as the range, so output time and source time coincide
  const whole = { start: clip.sourceStart, end: clip.sourceEnd, sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd, cuts: [], subtitles: false }
  const project = migrateLegacy(request.layout, whole, await deps.probe(source))
  const output = join(tmpdir(), `picco-preview-${randomUUID()}.jpg`)
  try {
    await deps.run(deps.ffmpeg, projectPreviewArgs(source, project, output, at))
    return await readFile(output)
  } finally {
    await rm(output, { force: true })
  }
}
