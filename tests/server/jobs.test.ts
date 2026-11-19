import { describe, expect, it } from 'vitest'
import { createJobManager, type PipelineStarter } from '../../src/server/jobs.ts'
import type { PipelineConfig, PipelineDeps } from '../../src/pipeline.ts'
import { bins } from './helpers.ts'

interface Deferred {
  readonly promise: Promise<unknown>
  readonly resolve: () => void
  readonly reject: (error: Error) => void
}

function deferred(): Deferred {
  let resolve: () => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<unknown>((res, rej) => {
    resolve = () => res(undefined)
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function setup() {
  const pending = deferred()
  const started: { config: PipelineConfig; deps: PipelineDeps }[] = []
  const pipeline: PipelineStarter = (config, deps) => {
    started.push({ config, deps })
    return pending.promise
  }
  const jobs = createJobManager({
    outputRoot: '/out',
    bins,
    run: async () => ({ stdout: '', stderr: '' }),
    pipeline,
    now: () => new Date('2026-11-18T10:15:00Z'),
  })
  return { jobs, pending, started }
}

describe('job manager', () => {
  it('starts the pipeline in a fresh, timestamped run folder', () => {
    const { jobs, started } = setup()

    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: { kind: 'crop' } })

    expect(job).toMatchObject({ id: '2001234567-20261118-101500', status: 'running', runId: '2001234567-20261118-101500' })
    expect(started[0]?.config).toMatchObject({
      vodId: '2001234567',
      outDir: '/out/2001234567-20261118-101500',
      maxClips: 3,
      cut: true,
      layout: { kind: 'crop' },
    })
  })

  it('collects progress logs and marks the job done', async () => {
    const { jobs, pending, started } = setup()
    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    started[0]?.deps.log('Downloading chat…')
    pending.resolve()
    await flush()

    expect(jobs.get(job.id)).toMatchObject({ status: 'done', logs: ['Downloading chat…'], error: null })
    expect(jobs.get(job.id)?.finishedAt).not.toBeNull()
  })

  it('records the error when the pipeline fails', async () => {
    const { jobs, pending } = setup()
    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    pending.reject(new Error('Command not found: yt-dlp'))
    await flush()

    expect(jobs.get(job.id)).toMatchObject({ status: 'failed', error: 'Command not found: yt-dlp' })
  })

  it('runs one job at a time', () => {
    const { jobs } = setup()
    jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    expect(() => jobs.start({ vodId: '2009999999', maxClips: 3, layout: null })).toThrow(
      expect.objectContaining({ status: 409 }),
    )
  })

  it('keeps only the most recent log lines', () => {
    const { jobs, started } = setup()
    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    for (let i = 0; i < 250; i += 1) started[0]?.deps.log(`line ${i}`)

    const logs = jobs.get(job.id)?.logs ?? []
    expect(logs).toHaveLength(200)
    expect(logs.at(-1)).toBe('line 249')
  })

  it('lists jobs and returns null for unknown ids', () => {
    const { jobs } = setup()
    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    expect(jobs.list().map((j) => j.id)).toEqual([job.id])
    expect(jobs.get('missing')).toBeNull()
  })

  it('marks the job failed when the pipeline throws before returning a promise', () => {
    const jobs = createJobManager({
      outputRoot: '/out',
      bins,
      run: async () => ({ stdout: '', stderr: '' }),
      pipeline: () => {
        throw new Error('boom')
      },
    })

    const job = jobs.start({ vodId: '2001234567', maxClips: 3, layout: null })

    expect(jobs.get(job.id)).toMatchObject({ status: 'failed', error: 'boom' })
  })
})
