import { join } from 'node:path'
import { probeVideo } from '../infra/probe.ts'
import type { CommandRunner } from '../infra/process.ts'
import type { Layout } from '../infra/vertical.ts'
import { runPipeline, type Binaries, type PipelineConfig, type PipelineDeps } from '../pipeline.ts'
import { HttpError } from './errors.ts'

const MAX_LOG_LINES = 200

export type PipelineStarter = (config: PipelineConfig, deps: PipelineDeps) => Promise<unknown>
export type JobStatus = 'running' | 'done' | 'failed'

export interface JobRequest {
  readonly vodId: string
  readonly maxClips: number
  readonly layout: Layout | null
}

export interface Job {
  readonly id: string
  /** Output folder name; becomes a run once the pipeline writes its analysis. */
  readonly runId: string
  readonly vodId: string
  readonly status: JobStatus
  readonly logs: readonly string[]
  readonly error: string | null
  readonly startedAt: string
  readonly finishedAt: string | null
}

export interface JobManager {
  start(request: JobRequest): Job
  get(id: string): Job | null
  list(): Job[]
}

export interface JobManagerOptions {
  readonly outputRoot: string
  readonly bins: Binaries
  readonly run: CommandRunner
  readonly pipeline?: PipelineStarter
  readonly now?: () => Date
}

const pad = (value: number): string => String(value).padStart(2, '0')

function stamp(date: Date): string {
  const day = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
  return `${day}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
}

/** Runs the pipeline in the background, one job at a time, keeping progress in memory. */
export function createJobManager(options: JobManagerOptions): JobManager {
  const { outputRoot, bins, run, pipeline = runPipeline, now = () => new Date() } = options
  const jobs = new Map<string, Job>()

  const update = (id: string, change: (job: Job) => Job): void => {
    const job = jobs.get(id)
    if (job) jobs.set(id, change(job))
  }

  const finish = (id: string, error: unknown): void =>
    update(id, (job) => ({
      ...job,
      status: error === null ? 'done' : 'failed',
      error: error === null ? null : error instanceof Error ? error.message : String(error),
      finishedAt: now().toISOString(),
    }))

  const uniqueId = (base: string): string => {
    let id = base
    for (let n = 2; jobs.has(id); n += 1) id = `${base}-${n}`
    return id
  }

  return {
    start(request) {
      if ([...jobs.values()].some((job) => job.status === 'running')) {
        throw new HttpError(409, 'A job is already running, wait for it to finish')
      }
      const startedAt = now()
      const id = uniqueId(`${request.vodId}-${stamp(startedAt)}`)
      const job: Job = {
        id,
        runId: id,
        vodId: request.vodId,
        status: 'running',
        logs: [],
        error: null,
        startedAt: startedAt.toISOString(),
        finishedAt: null,
      }
      jobs.set(id, job)

      const log = (line: string): void => update(id, (j) => ({ ...j, logs: [...j.logs, line].slice(-MAX_LOG_LINES) }))
      const config: PipelineConfig = {
        vodId: request.vodId,
        outDir: join(outputRoot, id),
        maxClips: request.maxClips,
        cut: true,
        bins,
        layout: request.layout,
      }
      try {
        pipeline(config, { run, log, probe: (path) => probeVideo(run, bins.ffmpeg, path) }).then(
          () => finish(id, null),
          (error: unknown) => finish(id, error),
        )
      } catch (error: unknown) {
        finish(id, error)
      }
      return job
    },
    get: (id) => jobs.get(id) ?? null,
    list: () => [...jobs.values()].toSorted((a, b) => b.startedAt.localeCompare(a.startedAt)),
  }
}
