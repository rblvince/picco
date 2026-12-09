import { MAX_REJECT_REASONS, REJECT_REASONS, type RejectReason } from '../../../src/core/reject-reasons.ts'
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


export function clipFlags(clip: RunClip, job: PublishJob | null | undefined): ClipFlags {
  return {
    approved: clip.status === 'approved',
    subtitled: clip.subtitles,
    captioned: clip.caption !== null,
    sent: job?.state === 'inbox',
  }
}

/** True while the server is editing the approved clip in the house style (queued or running). */
export const houseEditing = (clip: RunClip): boolean => clip.editing === 'queued' || clip.editing === 'editing'

/**
 * The next decision for a clip: approve it, and the house style edits it; then publish. Retouching by hand
 * is the fallback when there is no subtitled render yet and the automatic edit is not under way.
 */
export function currentStep(clip: RunClip): Step {
  if (clip.file === null || clip.status !== 'approved' || houseEditing(clip)) return 'review'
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

export type Shortcut =
  | { readonly kind: 'next' | 'prev' | 'approve' | 'reject' }
  | { readonly kind: 'reason'; readonly reason: RejectReason }

/** Picks a reason, or drops it if already chosen; past the limit the oldest one goes. */
export function toggleReason(reasons: readonly RejectReason[], reason: RejectReason): RejectReason[] {
  if (reasons.includes(reason)) return reasons.filter((r) => r !== reason)
  return [...reasons, reason].slice(-MAX_REJECT_REASONS)
}

/** Review keys: J/K move between clips, A approves, X discards. Trimming has its own keys in the editor. */
export function shortcut(key: string): Shortcut | null {
  switch (key.toLowerCase()) {
    case 'j':
      return { kind: 'next' }
    case 'k':
      return { kind: 'prev' }
    case 'a':
      return { kind: 'approve' }
    case 'x':
      return { kind: 'reject' }
    default: {
      // 1–7 tag a rejected clip with a reason, in chip order.
      const reason = /^[1-9]$/.test(key) ? REJECT_REASONS[Number(key) - 1] : undefined
      return reason ? { kind: 'reason', reason } : null
    }
  }
}
