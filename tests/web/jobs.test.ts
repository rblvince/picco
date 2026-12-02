import { describe, expect, it } from 'vitest'
import type { Job } from '../../web/src/lib/api.ts'
import { canStartJob, runningJob } from '../../web/src/lib/jobs.ts'

const job = (status: Job['status']): Job => ({
  id: 'j1',
  runId: 'r1',
  vodId: '2941613468',
  status,
  logs: [],
  error: null,
  startedAt: '2026-11-30T18:00:00.000Z',
  finishedAt: status === 'running' ? null : '2026-11-30T18:01:00.000Z',
})

describe('canStartJob', () => {
  it('allows a new analysis when no job has been started', () => {
    expect(canStartJob(null)).toBe(true)
  })

  it('blocks a new analysis while the current job is running', () => {
    expect(canStartJob(job('running'))).toBe(false)
  })

  it('allows a retry after the current job failed', () => {
    expect(canStartJob(job('failed'))).toBe(true)
  })

  it('allows another analysis after the current job is done', () => {
    expect(canStartJob(job('done'))).toBe(true)
  })
})

describe('runningJob', () => {
  it('finds the analysis still running on the server, so a reload shows it again', () => {
    const running = { ...job('running'), id: 'j2' }
    expect(runningJob([job('done'), running, job('failed')])).toBe(running)
  })

  it('gives nothing when the server has no analysis running', () => {
    expect(runningJob([job('done'), job('failed')])).toBeNull()
    expect(runningJob([])).toBeNull()
  })
})
