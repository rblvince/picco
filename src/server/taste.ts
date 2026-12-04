/**
 * Taste feature for the API: background measurement of runs, one at a time, and the labelled dataset
 * (every approved or rejected clip with its features) that the taste page will read.
 */
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RejectReason } from '../core/reject-reasons.ts'
import { getRun, runDir, type RunClip } from './runs.ts'
import { readFeatureRecord, type FeatureRecord, type RunMeasurement } from './taste-measure.ts'

export type MeasureState = 'running' | 'done' | 'failed'

export interface MeasureStatus extends RunMeasurement {
  readonly runId: string
  readonly state: MeasureState
  readonly error: string | null
}

/** What the user changed after the decision: a hint, kept apart from the measured features. */
export interface ClipEdits {
  /** Seconds removed at the start and at the end of the proposed window. */
  readonly trimStart: number
  readonly trimEnd: number
  readonly cuts: number
  readonly layout: string | null
}

export interface TasteRow {
  readonly runId: string
  readonly rank: number
  readonly streamer: string | null
  readonly status: 'approved' | 'rejected'
  readonly reasons: readonly RejectReason[]
  readonly edits: ClipEdits
  /** Null until the clip is measured with the current version. */
  readonly features: FeatureRecord | null
}

export interface TasteFeature {
  /** Starts measuring a run in the background; a run already being measured is left alone. */
  start(runId: string): MeasureStatus
  status(runId: string): MeasureStatus | null
  dataset(): Promise<TasteRow[]>
}

export interface TasteOptions {
  readonly outputRoot: string
  readonly measure: (runId: string) => Promise<RunMeasurement>
  readonly logError: (error: unknown) => void
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

type Decided = RunClip & { readonly status: TasteRow['status'] }
const isDecided = (clip: RunClip): clip is Decided => clip.status === 'approved' || clip.status === 'rejected'

/** Folders that look like runs; a folder whose id is invalid is refused later by getRun and reported. */
async function runIds(root: string): Promise<string[]> {
  if (!existsSync(root)) return []
  const entries = await readdir(root, { withFileTypes: true })
  return entries.filter((e) => e.isDirectory() && existsSync(join(root, e.name, 'analysis.json'))).map((e) => e.name)
}

function editsOf(clip: RunClip): ClipEdits {
  return {
    trimStart: clip.start - clip.sourceStart,
    trimEnd: clip.sourceEnd - clip.end,
    cuts: clip.cuts.length,
    layout: clip.layout?.kind ?? null,
  }
}

async function runRows(root: string, runId: string): Promise<TasteRow[]> {
  const run = await getRun(root, runId)
  const dir = runDir(root, runId)
  return Promise.all(
    run.clips.filter(isDecided).map(async (clip) => ({
      runId,
      rank: clip.rank,
      streamer: run.streamer,
      status: clip.status,
      reasons: clip.reasons,
      edits: editsOf(clip),
      features: await readFeatureRecord(dir, clip.rank),
    })),
  )
}

export function createTaste(options: TasteOptions): TasteFeature {
  const { outputRoot, measure, logError } = options
  const statuses = new Map<string, MeasureStatus>()
  /** Runs are measured strictly one after another: whisper and ffmpeg are heavy on this Mac. */
  let chain: Promise<void> = Promise.resolve()

  const finish = (runId: string, change: Partial<MeasureStatus>): void => {
    const current = statuses.get(runId)
    if (current) statuses.set(runId, { ...current, ...change })
  }

  const work = async (runId: string): Promise<void> => {
    try {
      finish(runId, { state: 'done', ...(await measure(runId)) })
    } catch (error: unknown) {
      logError(error)
      finish(runId, { state: 'failed', error: errorMessage(error) })
    }
  }

  return {
    start(runId) {
      const current = statuses.get(runId)
      if (current?.state === 'running') return current
      const status: MeasureStatus = { runId, state: 'running', measured: 0, skipped: 0, failed: [], error: null }
      statuses.set(runId, status)
      // A throwing logger must not leave the chain rejected, or every later run would stay "running".
      chain = chain.then(() => work(runId)).catch(() => finish(runId, { state: 'failed', error: 'Measurement crashed' }))
      return status
    },

    status: (runId) => statuses.get(runId) ?? null,

    /** A broken run is reported and left out, so it cannot hide the clips of the healthy ones. */
    async dataset() {
      const results = await Promise.allSettled((await runIds(outputRoot)).map((id) => runRows(outputRoot, id)))
      return results.flatMap((result) => {
        if (result.status === 'fulfilled') return result.value
        logError(result.reason)
        return []
      })
    },
  }
}
