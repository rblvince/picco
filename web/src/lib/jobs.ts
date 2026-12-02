import type { Job } from './api.ts'

/** A new analysis may start unless the last one is still running; a failed job must not block retries. */
export const canStartJob = (job: Job | null): boolean => job?.status !== 'running'

/** The analysis still running on the server, if any: the page picks it up again after a reload. */
export const runningJob = (jobs: readonly Job[]): Job | null => jobs.find((job) => job.status === 'running') ?? null
