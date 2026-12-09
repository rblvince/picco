/**
 * Approving is editing (spec 2026-12-09 S6): each approved clip is edited with the house recipe and rendered,
 * one at a time, in the order of approval. A clip the user already edited by hand is never touched, a clip
 * the user is rendering by hand is skipped, and a rejection drops the clip from the queue (or keeps the
 * running edit unsaved).
 */
import { houseProject } from '../core/edl/house-style.ts'
import { keptSpansOf } from '../core/edl/evaluate.ts'
import { camRegionOf, chatRatio, type PresetContext } from '../core/edl/presets.ts'
import { extentOf } from '../core/edl/segments.ts'
import { heatInSpans } from '../core/signature.ts'
import type { RoughTuning } from '../core/edl/rough.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { HttpError } from './errors.ts'
import type { RunClip, RunDetail } from './runs.ts'
import type { ClipSpeech } from './speech.ts'

export interface HouseEditDeps {
  readonly open: (runId: string, rank: number) => Promise<ClipProject>
  /** True when the clip already carries the user's own work (a saved project or a subtitled render). */
  readonly handEdited: (runId: string, rank: number, project: ClipProject) => Promise<boolean>
  readonly save: (runId: string, rank: number, project: ClipProject) => Promise<{ revision: number }>
  readonly render: (runId: string, rank: number, project: ClipProject) => Promise<unknown>
  /** Fails with an HttpError when the clip cannot be transcribed: the clip is then edited without speech. */
  readonly speech: (runId: string, rank: number) => Promise<ClipSpeech>
  readonly context: (runId: string, rank: number, project: ClipProject) => Promise<PresetContext>
  readonly tuning: () => Promise<RoughTuning | undefined>
  /** The render lock shared with the editor's own renders: false when it is already held. */
  readonly lock: (key: string) => boolean
  readonly unlock: (key: string) => void
  /** After a finished edit (the outbox picks the new video up). */
  readonly done: (runId: string, rank: number) => Promise<void>
  readonly logError: (error: unknown) => void
}

export type HouseEditState = 'queued' | 'editing' | 'failed'

export interface HouseEditor {
  enqueue(runId: string, rank: number): void
  cancel(runId: string, rank: number): void
  /** Where the clip is in the queue; null when it has nothing pending. */
  state(runId: string, rank: number): HouseEditState | null
  /** Resolves once the queue is empty (tests and shutdown). */
  idle(): Promise<void>
}

interface Job {
  readonly runId: string
  readonly rank: number
}

export const houseKey = (runId: string, rank: number): string => `${runId}#${rank}`

export function createHouseEditor(deps: HouseEditDeps): HouseEditor {
  const states = new Map<string, HouseEditState>()
  const cancelled = new Set<string>()
  let queue: readonly Job[] = []
  let running: Promise<void> | null = null

  async function speechOf(job: Job): Promise<ClipSpeech | null> {
    try {
      return await deps.speech(job.runId, job.rank)
    } catch (error: unknown) {
      if (!(error instanceof HttpError)) deps.logError(error)
      return null
    }
  }

  async function edit(job: Job, key: string): Promise<void> {
    const base = await deps.open(job.runId, job.rank)
    if (await deps.handEdited(job.runId, job.rank, base)) return // the user's version stands
    if (!deps.lock(key)) return // being rendered by hand right now
    try {
      const [rough, preset, tuning] = await Promise.all([
        speechOf(job),
        deps.context(job.runId, job.rank, base),
        deps.tuning(),
      ])
      const project = houseProject(base, { preset, rough, ...(tuning && { tuning }) })
      if (cancelled.has(key)) return
      await deps.render(job.runId, job.rank, project)
      if (cancelled.has(key)) return
      await deps.save(job.runId, job.rank, project)
      await deps.done(job.runId, job.rank)
    } finally {
      deps.unlock(key)
    }
  }

  async function drain(): Promise<void> {
    for (let job = queue[0]; job; job = queue[0]) {
      queue = queue.slice(1)
      const key = houseKey(job.runId, job.rank)
      states.set(key, 'editing')
      try {
        await edit(job, key)
        states.delete(key)
      } catch (error: unknown) {
        deps.logError(error)
        states.set(key, 'failed')
      } finally {
        cancelled.delete(key)
      }
    }
  }

  const pump = (): void => {
    if (running) return
    running = drain().finally(() => {
      running = null
    })
  }

  return {
    enqueue(runId, rank) {
      const key = houseKey(runId, rank)
      const current = states.get(key)
      if (current === 'editing') {
        cancelled.delete(key) // approved again before the edit finished: the rejection no longer holds
        return
      }
      if (current === 'queued') return
      states.set(key, 'queued')
      queue = [...queue, { runId, rank }]
      pump()
    },
    cancel(runId, rank) {
      const key = houseKey(runId, rank)
      const current = states.get(key)
      if (current === 'editing') {
        cancelled.add(key)
        return
      }
      queue = queue.filter((job) => houseKey(job.runId, job.rank) !== key)
      states.delete(key)
    },
    state: (runId, rank) => states.get(houseKey(runId, rank)) ?? null,
    async idle() {
      while (running) await running
    },
  }
}

/** What the framing preset reads for a clip: its marked facecam (none means Cinema), the chat heat and peak. */
export function presetContextOf(run: RunDetail, clip: RunClip, project: ClipProject): PresetContext {
  return {
    cam: camRegionOf(project, clip.layout),
    peakAt: clip.peakAt,
    heat: heatInSpans(run.buckets, run.bucketSeconds, keptSpansOf(project)),
    chatRatio: chatRatio(run.buckets, extentOf(project)),
  }
}

/** A saved project, or a subtitled render from before the house style (it may already be scheduled). */
export const isHandEdited = (clip: RunClip, project: ClipProject): boolean => project.revision > 0 || clip.subtitles
