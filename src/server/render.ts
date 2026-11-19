import { randomUUID } from 'node:crypto'
import { copyFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ffmpegCutArgs } from '../infra/media.ts'
import type { CommandRunner } from '../infra/process.ts'
import { verticalArgs, type Layout } from '../infra/vertical.ts'
import { HttpError } from './errors.ts'
import { getRun, runDir, updateClipEdit, type RunClip } from './runs.ts'

export const MIN_CLIP_SECONDS = 5
const EPSILON = 1e-6

export interface RenderRequest {
  readonly layout: Layout | null
  /** New range in VOD seconds; must lie inside the clip's source cut. */
  readonly start: number
  readonly end: number
}

export interface RenderDeps {
  readonly run: CommandRunner
  readonly ffmpeg: string
}

function assertRange(clip: RunClip, { start, end }: RenderRequest): void {
  if (start < clip.sourceStart - EPSILON || end > clip.sourceEnd + EPSILON) {
    throw new HttpError(400, `The range must stay inside ${clip.sourceStart}s – ${clip.sourceEnd}s`)
  }
  if (end - start < MIN_CLIP_SECONDS) throw new HttpError(400, `A clip must last at least ${MIN_CLIP_SECONDS}s`)
}

/** Horizontal clips have no separate source yet: keep the original cut before overwriting it. */
async function ensureSource(dir: string, clip: RunClip, file: string): Promise<string> {
  if (clip.sourceFile && clip.sourceFile !== file) return join(dir, clip.sourceFile)
  const source = join(dir, file.replace(/\.mp4$/, '.source.mp4'))
  await copyFile(join(dir, file), source)
  return source
}

function renderArgs(source: string, request: RenderRequest, clip: RunClip, output: string): string[] {
  const offset = request.start - clip.sourceStart
  const duration = request.end - request.start
  if (request.layout) return verticalArgs(source, request.layout, output, { offset, duration })
  return ffmpegCutArgs(source, { start: offset, end: offset + duration, peakAt: offset, score: clip.score }, output)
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

  const source = await ensureSource(dir, clip, clip.file)
  const tmp = join(dir, `${clip.file.replace(/\.mp4$/, '')}.render-${randomUUID().slice(0, 8)}.mp4`)
  try {
    await deps.run(deps.ffmpeg, renderArgs(source, request, clip, tmp))
    await rename(tmp, join(dir, clip.file))
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  }
  return updateClipEdit(root, id, rank, { layout: request.layout, start: request.start, end: request.end })
}
