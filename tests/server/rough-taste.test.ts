import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROUGH_TUNING } from '../../src/core/edl/rough.ts'
import { MIN_VERDICTS, type RoughVerdict } from '../../src/core/edl/rough-taste.ts'
import { createApp } from '../../src/server/app.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import { fileRoughTaste, MAX_STORED_VERDICTS, type RoughTasteFeature } from '../../src/server/rough-taste.ts'

const filler = (accepted: boolean): RoughVerdict => ({ reason: 'filler', seconds: 0.3, accepted })
const jobs = { list: () => [], get: () => undefined, start: vi.fn() } as unknown as JobManager

describe('fileRoughTaste', () => {
  let dir: string

  beforeEach(async () => {
    dir = join(await mkdtemp(join(tmpdir(), 'picco-rough-')), '.picco')
  })

  afterEach(async () => {
    await rm(join(dir, '..'), { recursive: true, force: true })
  })

  it('starts on the defaults and learns once enough choices are recorded, across restarts', async () => {
    expect(await fileRoughTaste(dir).tuning()).toEqual(DEFAULT_ROUGH_TUNING)
    await fileRoughTaste(dir).record(Array.from({ length: MIN_VERDICTS }, () => filler(false)))
    expect(await fileRoughTaste(dir).tuning()).toEqual({ ...DEFAULT_ROUGH_TUNING, offByDefault: ['filler'], samples: MIN_VERDICTS })
  })

  it('keeps only the latest choices, so old habits fade', async () => {
    const store = fileRoughTaste(dir)
    await store.record(Array.from({ length: MAX_STORED_VERDICTS }, () => filler(false)))
    await store.record(Array.from({ length: MAX_STORED_VERDICTS }, () => filler(true)))
    expect((await store.tuning()).samples).toBe(MAX_STORED_VERDICTS)
    expect((await store.tuning()).offByDefault).toEqual([])
  })

  it('does not lose choices recorded at the same time', async () => {
    const store = fileRoughTaste(dir)
    await Promise.all([store.record([filler(true)]), store.record([filler(false)]), store.record([filler(true)])])
    expect((await store.tuning()).samples).toBe(3)
  })

  it('sets a damaged record aside and starts over', async () => {
    const store = fileRoughTaste(dir)
    await store.record([filler(true)])
    await writeFile(join(dir, 'rough-verdicts.json'), '{ not json')
    const damaged = vi.fn()
    expect(await fileRoughTaste(dir, damaged).tuning()).toEqual(DEFAULT_ROUGH_TUNING)
    expect(damaged).toHaveBeenCalledOnce()
    expect((await readdir(dir)).some((name) => name.endsWith('.bad'))).toBe(true)
  })
})

describe('rough taste routes', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-rough-app-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })
  const app = (roughTaste?: RoughTasteFeature) => createApp({ outputRoot: root, jobs, render: vi.fn(), roughTaste })

  it('records the choices of an applied proposal and answers the learned tuning', async () => {
    const store = fileRoughTaste(join(root, '.picco'))
    const verdicts = Array.from({ length: MIN_VERDICTS }, () => filler(false))
    await request(app(store)).post('/api/taste/rough').send({ verdicts }).expect(201)
    const { body } = await request(app(store)).get('/api/taste/rough').expect(200)
    expect(body.data).toEqual({ ...DEFAULT_ROUGH_TUNING, offByDefault: ['filler'], samples: MIN_VERDICTS })
  })

  it('refuses malformed choices', async () => {
    const store = fileRoughTaste(join(root, '.picco'))
    await request(app(store)).post('/api/taste/rough').send({ verdicts: [{ reason: 'nope', seconds: 1, accepted: true }] }).expect(400)
    await request(app(store)).post('/api/taste/rough').send({ verdicts: [{ reason: 'pause', seconds: -1, accepted: true }] }).expect(400)
    await request(app(store)).post('/api/taste/rough').send({ verdicts: [] }).expect(400)
  })

  it('answers 503 without a store', async () => {
    await request(app()).get('/api/taste/rough').expect(503)
    await request(app()).post('/api/taste/rough').send({ verdicts: [filler(true)] }).expect(503)
  })
})
