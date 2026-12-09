import { existsSync } from 'node:fs'
import type { Span } from '../core/cuts.ts'
import { readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { z } from 'zod'
import type { Bucket, Peak } from '../core/types.ts'
import type { Layout } from '../infra/vertical.ts'
import { MAX_CAPTION_LENGTH } from '../core/caption.ts'
import { HttpError } from './errors.ts'
import type { HouseEditState } from './house-edit.ts'
import { clipStatusSchema, layoutSchema, rejectReasonsSchema, type ClipStatus } from './schemas.ts'
import type { RejectReason } from '../core/reject-reasons.ts'

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/
const MEDIA_FILE = /^clip-\d{2}(\.source)?\.mp4$/
const ANALYSIS_FILE = 'analysis.json'
const REVIEW_FILE = 'review.json'

const analysisSchema = z.object({
  source: z.object({ vodId: z.string().nullable() }).optional(),
  streamer: z.string().nullable(),
  durationSeconds: z.number(),
  layout: layoutSchema.nullable().optional(),
  bucketSeconds: z.number(),
  buckets: z.array(z.object({ start: z.number(), messages: z.number(), uniqueUsers: z.number(), hype: z.number() })),
  peaks: z.array(z.object({ start: z.number(), end: z.number(), peakAt: z.number(), score: z.number() })),
  clips: z.array(
    z.object({
      rank: z.number().int(),
      start: z.number(),
      end: z.number(),
      peakAt: z.number(),
      score: z.number(),
      file: z.string().nullable(),
    }),
  ),
})
export type Analysis = z.infer<typeof analysisSchema>

const clipEditSchema = z.object({
  status: clipStatusSchema.optional(),
  layout: layoutSchema.nullable().optional(),
  start: z.number().optional(),
  end: z.number().optional(),
  subtitles: z.boolean().optional(),
  cuts: z.array(z.object({ start: z.number(), end: z.number() })).optional(),
  /** null restores the default caption. */
  caption: z.string().max(MAX_CAPTION_LENGTH).nullable().optional(),
  /** Why the clip was rejected; only meaningful while the status is rejected. */
  reasons: rejectReasonsSchema.optional(),
})
export type ClipEdit = z.infer<typeof clipEditSchema>

const reviewSchema = z.object({ clips: z.record(z.string(), clipEditSchema) })
type Review = z.infer<typeof reviewSchema>

export interface RunSummary {
  readonly id: string
  readonly vodId: string | null
  readonly streamer: string | null
  readonly durationSeconds: number
  readonly createdAt: string
  readonly clipCount: number
  readonly approvedCount: number
}

export interface RunClip {
  readonly rank: number
  /** Current range in VOD seconds (after any trim). */
  readonly start: number
  readonly end: number
  readonly peakAt: number
  readonly score: number
  /** Range of the VOD covered by the horizontal source file. */
  readonly sourceStart: number
  readonly sourceEnd: number
  readonly status: ClipStatus
  readonly layout: Layout | null
  /** Whether the final file has burned-in captions. */
  readonly subtitles: boolean
  /** Parts removed from the range at the last render, in VOD seconds. */
  readonly cuts: readonly Span[]
  /** Caption saved for TikTok, null when the default one is used. */
  readonly caption: string | null
  /** Why the clip was rejected, empty unless it is. */
  readonly reasons: readonly RejectReason[]
  /** Basename of the clip to publish, null when the run was analysis-only. */
  readonly file: string | null
  /** Basename of the horizontal cut used for re-rendering. */
  readonly sourceFile: string | null
  /** Modification time of the final file, for cache busting. */
  readonly version: number
  /** Set by the API while a render of this clip is in flight; never stored. */
  readonly rendering?: boolean
  /** Set by the API: where the clip is in the house-style edit queue (S6), null when nothing is pending. */
  readonly editing?: HouseEditState | null
}

export interface RunDetail extends Omit<RunSummary, 'clipCount' | 'approvedCount'> {
  readonly layout: Layout | null
  readonly bucketSeconds: number
  readonly buckets: readonly Bucket[]
  readonly peaks: readonly Peak[]
  readonly clips: readonly RunClip[]
}

export function runDir(root: string, id: string): string {
  if (!RUN_ID.test(id)) throw new HttpError(400, `Invalid run id`)
  return join(root, id)
}

async function readJson<T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> {
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch (error: unknown) {
    throw new HttpError(500, `Cannot read ${what}`, { cause: error })
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new HttpError(500, `${what} is malformed`)
  return parsed.data
}

async function loadAnalysis(dir: string, id: string): Promise<Analysis> {
  const path = join(dir, ANALYSIS_FILE)
  if (!existsSync(path)) throw new HttpError(404, `Run ${id} not found`)
  return readJson(path, analysisSchema, `analysis of run ${id}`)
}

/** The analysis alone, without the review: all that taste measurement is allowed to see. */
export function readAnalysis(root: string, id: string): Promise<Analysis> {
  return loadAnalysis(runDir(root, id), id)
}

async function loadReview(dir: string, id: string): Promise<Review> {
  const path = join(dir, REVIEW_FILE)
  if (!existsSync(path)) return { clips: {} }
  return readJson(path, reviewSchema, `review of run ${id}`)
}

async function mtime(path: string): Promise<number> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return 0
  }
}

export const clipName = (rank: number): string => `clip-${String(rank).padStart(2, '0')}`

async function toRunClip(dir: string, clip: Analysis['clips'][number], runLayout: Layout | null, edit: ClipEdit | undefined): Promise<RunClip> {
  const file = clip.file ? basename(clip.file) : null
  const source = `${clipName(clip.rank)}.source.mp4`
  const sourceFile = file && existsSync(join(dir, source)) ? source : file
  return {
    rank: clip.rank,
    start: edit?.start ?? clip.start,
    end: edit?.end ?? clip.end,
    peakAt: clip.peakAt,
    score: clip.score,
    sourceStart: clip.start,
    sourceEnd: clip.end,
    status: edit?.status ?? 'pending',
    layout: edit?.layout === undefined ? runLayout : edit.layout,
    subtitles: edit?.subtitles ?? false,
    cuts: edit?.cuts ?? [],
    caption: edit?.caption ?? null,
    reasons: edit?.status === 'rejected' ? (edit.reasons ?? []) : [],
    file,
    sourceFile,
    version: file ? await mtime(join(dir, file)) : 0,
  }
}

export async function getRun(root: string, id: string): Promise<RunDetail> {
  const dir = runDir(root, id)
  const analysis = await loadAnalysis(dir, id)
  const review = await loadReview(dir, id)
  const layout = analysis.layout ?? null
  const clips = await Promise.all(
    analysis.clips.map((clip) => toRunClip(dir, clip, layout, review.clips[String(clip.rank)])),
  )
  return {
    id,
    vodId: analysis.source?.vodId ?? null,
    streamer: analysis.streamer,
    durationSeconds: analysis.durationSeconds,
    createdAt: new Date(await mtime(join(dir, ANALYSIS_FILE))).toISOString(),
    layout,
    bucketSeconds: analysis.bucketSeconds,
    buckets: analysis.buckets,
    peaks: analysis.peaks,
    clips,
  }
}

async function summarise(root: string, id: string): Promise<RunSummary | null> {
  if (!RUN_ID.test(id) || !existsSync(join(root, id, ANALYSIS_FILE))) return null
  const run = await getRun(root, id)
  return {
    id,
    vodId: run.vodId,
    streamer: run.streamer,
    durationSeconds: run.durationSeconds,
    createdAt: run.createdAt,
    clipCount: run.clips.length,
    approvedCount: run.clips.filter((clip) => clip.status === 'approved').length,
  }
}

export async function listRuns(root: string): Promise<RunSummary[]> {
  if (!existsSync(root)) return []
  const entries = await readdir(root, { withFileTypes: true })
  const summaries = await Promise.all(entries.filter((e) => e.isDirectory()).map((e) => summarise(root, e.name)))
  return summaries
    .filter((run): run is RunSummary => run !== null)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Serialises review writes per run so concurrent edits never lose each other. */
const writeQueues = new Map<string, Promise<unknown>>()

export function queued<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(key) ?? Promise.resolve()
  const next = previous.then(task, task)
  writeQueues.set(key, next.catch(() => undefined))
  return next
}

export function updateClipEdit(root: string, id: string, rank: number, edit: ClipEdit): Promise<RunClip> {
  const dir = runDir(root, id)
  return queued(dir, async () => {
    const run = await getRun(root, id)
    if (!run.clips.some((clip) => clip.rank === rank)) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)

    const review = await loadReview(dir, id)
    const key = String(rank)
    const next: Review = { clips: { ...review.clips, [key]: { ...review.clips[key], ...edit } } }
    const tmp = join(dir, `${REVIEW_FILE}.tmp`)
    await writeFile(tmp, JSON.stringify(next, null, 2))
    await rename(tmp, join(dir, REVIEW_FILE))

    const updated = (await getRun(root, id)).clips.find((clip) => clip.rank === rank)
    if (!updated) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
    return updated
  })
}

/** Resolves a clip video inside a run folder; anything else is reported as missing. */
export async function mediaPath(root: string, id: string, file: string): Promise<string> {
  const dir = runDir(root, id)
  const path = join(dir, file)
  if (!MEDIA_FILE.test(file) || !existsSync(path)) throw new HttpError(404, `Media ${file} not found`)
  // A symlink in the run folder must not serve a file from elsewhere on the disk.
  const [real, realRoot] = await Promise.all([realpath(path), realpath(root)])
  if (!real.startsWith(realRoot + sep)) throw new HttpError(404, `Media ${file} not found`)
  return path
}
