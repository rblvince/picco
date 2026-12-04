import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/server/app.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import { createTaste, type TasteFeature } from '../../src/server/taste.ts'
import { FEATURES_VERSION } from '../../src/server/taste-measure.ts'
import { makeRun } from './helpers.ts'

const RUN = '2001234567-20261204-120000'
const jobs = { start: vi.fn(), get: vi.fn(() => null), list: vi.fn(() => []) } as unknown as JobManager
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('taste feature', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-taste-api-'))
    await makeRun(root, RUN)
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const app = (taste?: TasteFeature) => createApp({ outputRoot: root, jobs, render: vi.fn(), taste })

  it('measures a run in the background and reports how it went', async () => {
    const measure = vi.fn(async () => ({ measured: 2, skipped: 0, failed: [] }))
    const taste = createTaste({ outputRoot: root, measure, logError: vi.fn() })

    const started = await request(app(taste)).post(`/api/runs/${RUN}/measure`).send({}).expect(202)
    expect(started.body.data).toMatchObject({ runId: RUN, state: 'running' })
    await settle()

    const done = await request(app(taste)).get(`/api/runs/${RUN}/measure`).expect(200)
    expect(done.body.data).toMatchObject({ state: 'done', measured: 2, skipped: 0, failed: [] })
    expect(measure).toHaveBeenCalledWith(RUN)
  })

  it('measures one run at a time and does not start a run twice', async () => {
    let release: () => void = () => {}
    const measure = vi.fn(() => new Promise<{ measured: number; skipped: number; failed: [] }>((resolve) => {
      release = () => resolve({ measured: 1, skipped: 0, failed: [] })
    }))
    const taste = createTaste({ outputRoot: root, measure, logError: vi.fn() })

    taste.start(RUN)
    taste.start(RUN)
    await settle()
    expect(measure).toHaveBeenCalledTimes(1)
    release()
    await settle()
    expect(taste.status(RUN)?.state).toBe('done')
  })

  it('records a failed measurement instead of crashing', async () => {
    const logError = vi.fn()
    const taste = createTaste({ outputRoot: root, measure: async () => Promise.reject(new Error('disk full')), logError })

    taste.start(RUN)
    await settle()

    expect(taste.status(RUN)).toMatchObject({ state: 'failed', error: 'disk full' })
    expect(logError).toHaveBeenCalled()
  })

  it('validates the run id and answers 404 before any measurement', async () => {
    const taste = createTaste({ outputRoot: root, measure: vi.fn(), logError: vi.fn() })

    await request(app(taste)).post('/api/runs/..%2Fetc/measure').send({}).expect(400)
    await request(app(taste)).post('/api/runs/2001234567-20990101-000000/measure').send({}).expect(404)
    await request(app(taste)).get(`/api/runs/${RUN}/measure`).expect(404)
  })

  it('answers 503 when the taste feature is not wired', async () => {
    await request(app()).post(`/api/runs/${RUN}/measure`).send({}).expect(503)
    await request(app()).get('/api/taste/dataset').expect(503)
  })

  it('lists only decided clips, with label, reasons, edits and features', async () => {
    await writeFile(
      join(root, RUN, 'review.json'),
      JSON.stringify({
        clips: {
          '1': { status: 'approved', start: 0, end: 0, cuts: [{ start: 1, end: 2 }] },
          '2': { status: 'rejected', reasons: ['duplicate'] },
        },
      }),
    )
    const record = { version: FEATURES_VERSION, measuredAt: '2026-12-04T12:00:00.000Z', features: { chat: { score: 1 } } }
    await writeFile(join(root, RUN, 'clip-02.features.json'), JSON.stringify(record))
    const taste = createTaste({ outputRoot: root, measure: vi.fn(), logError: vi.fn() })

    const res = await request(app(taste)).get('/api/taste/dataset').expect(200)
    const rows = res.body.data as Array<Record<string, unknown>>

    expect(rows.map((r) => [r.rank, r.status])).toEqual([
      [1, 'approved'],
      [2, 'rejected'],
    ])
    expect(rows[0]).toMatchObject({ runId: RUN, streamer: 'TestStreamer', features: null, edits: { cuts: 1 } })
    expect(rows[1]).toMatchObject({ reasons: ['duplicate'], features: record, edits: { trimStart: 0, trimEnd: 0, cuts: 0 } })
  })

  it('ignores a features file from another version or one that cannot be read', async () => {
    await writeFile(join(root, RUN, 'review.json'), JSON.stringify({ clips: { '1': { status: 'rejected' }, '2': { status: 'approved' } } }))
    await writeFile(join(root, RUN, 'clip-01.features.json'), JSON.stringify({ version: 0, measuredAt: 'x', features: {} }))
    await writeFile(join(root, RUN, 'clip-02.features.json'), '{ broken')
    const taste = createTaste({ outputRoot: root, measure: vi.fn(), logError: vi.fn() })

    const rows = (await taste.dataset()).map((r) => r.features)

    expect(rows).toEqual([null, null])
  })

  it('keeps the dataset of the healthy runs when one run is broken', async () => {
    await writeFile(join(root, RUN, 'review.json'), JSON.stringify({ clips: { '1': { status: 'approved' } } }))
    await makeRun(root, '2001234567-20261203-120000')
    await writeFile(join(root, '2001234567-20261203-120000', 'analysis.json'), '{ broken')
    const logError = vi.fn()
    const taste = createTaste({ outputRoot: root, measure: vi.fn(), logError })

    const rows = await taste.dataset()

    expect(rows.map((r) => [r.runId, r.rank])).toEqual([[RUN, 1]])
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('keeps measuring later runs even if logging a failure throws', async () => {
    const measure = vi.fn(async (runId: string) => {
      if (runId === RUN) throw new Error('first fails')
      return { measured: 1, skipped: 0, failed: [] }
    })
    const taste = createTaste({ outputRoot: root, measure, logError: () => { throw new Error('logger down') } })

    taste.start(RUN)
    taste.start('other-run')
    await settle()
    await settle()

    expect(taste.status('other-run')?.state).toBe('done')
  })
})
