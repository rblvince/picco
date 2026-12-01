import type { PublishJob, RunClip } from './api.ts'

/** The four status lights shown for every clip in the rail. */
export interface ClipFlags {
  readonly approved: boolean
  readonly subtitled: boolean
  readonly captioned: boolean
  readonly sent: boolean
}

export type Step = 'review' | 'trim' | 'publish'

export const STEPS: readonly Step[] = ['review', 'trim', 'publish']

export const TRIM_STEP_SECONDS = 0.5

export function clipFlags(clip: RunClip, job: PublishJob | null | undefined): ClipFlags {
  return {
    approved: clip.status === 'approved',
    subtitled: clip.subtitles,
    captioned: clip.caption !== null,
    sent: job?.state === 'inbox',
  }
}

/** The next decision for a clip: approve it, then give it a subtitled render, then publish. */
export function currentStep(clip: RunClip): Step {
  if (clip.file === null || clip.status !== 'approved') return 'review'
  return clip.subtitles ? 'publish' : 'trim'
}

export function stepAvailable(step: Step, clip: RunClip): boolean {
  if (step === 'review') return true
  if (clip.file === null) return false
  return step === 'trim' || clip.status === 'approved'
}

/** The rank before or after `rank` in list order; null at either end or for an unknown rank. */
export function neighbour(ranks: readonly number[], rank: number, direction: 1 | -1): number | null {
  const index = ranks.indexOf(rank)
  if (index === -1) return null
  return ranks[index + direction] ?? null
}

/** The most recent publish job of each clip in this run, keyed by rank. */
export function latestJobs(jobs: readonly PublishJob[], runId: string): Readonly<Record<number, PublishJob>> {
  return jobs
    .filter((job) => job.runId === runId)
    .reduce<Readonly<Record<number, PublishJob>>>((latest, job) => {
      const current = latest[job.rank]
      return current && current.startedAt >= job.startedAt ? latest : { ...latest, [job.rank]: job }
    }, {})
}

export interface RunProgress {
  readonly total: number
  readonly approved: number
  readonly sent: number
}

export function runProgress(clips: readonly RunClip[], jobs: Readonly<Record<number, PublishJob>>): RunProgress {
  return {
    total: clips.length,
    approved: clips.filter((clip) => clip.status === 'approved').length,
    sent: clips.filter((clip) => jobs[clip.rank]?.state === 'inbox').length,
  }
}

export interface TrimRange {
  readonly start: number
  readonly end: number
}

export interface TrimLimits {
  readonly min: number
  readonly max: number
  readonly minLength: number
}

export type Handle = 'start' | 'end'

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

/** Moves one trim handle, staying inside the source and never shorter than the minimum length. */
export function nudgeRange(range: TrimRange, handle: Handle, delta: number, limits: TrimLimits): TrimRange {
  if (handle === 'start') return { ...range, start: clamp(range.start + delta, limits.min, range.end - limits.minLength) }
  return { ...range, end: clamp(range.end + delta, range.start + limits.minLength, limits.max) }
}

/** Position of `time` on a track spanning [min, max], as a 0–100 percentage. */
export function rangePercent(time: number, min: number, max: number): number {
  if (max <= min) return 0
  return clamp(((time - min) / (max - min)) * 100, 0, 100)
}

export type Shortcut =
  | { readonly kind: 'next' | 'prev' | 'approve' | 'reject' }
  | { readonly kind: 'nudge'; readonly handle: Handle; readonly delta: number }

/** Review keys: J/K move between clips, A approves, X discards, arrows trim (Shift moves the end). */
export function shortcut(key: string, shift: boolean): Shortcut | null {
  const handle: Handle = shift ? 'end' : 'start'
  switch (key.toLowerCase()) {
    case 'j':
      return { kind: 'next' }
    case 'k':
      return { kind: 'prev' }
    case 'a':
      return { kind: 'approve' }
    case 'x':
      return { kind: 'reject' }
    case 'arrowleft':
      return { kind: 'nudge', handle, delta: -TRIM_STEP_SECONDS }
    case 'arrowright':
      return { kind: 'nudge', handle, delta: TRIM_STEP_SECONDS }
    default:
      return null
  }
}
