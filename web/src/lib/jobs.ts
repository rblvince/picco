import type { Job } from './api.ts'

/** A new analysis may start unless the last one is still running; a failed job must not block retries. */
export const canStartJob = (job: Job | null): boolean => job?.status !== 'running'
