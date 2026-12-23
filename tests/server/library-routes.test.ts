import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enqueue, updateEntry, type ClipKey, type LibraryEntry } from '../../src/core/library.ts'
import { createApp } from '../../src/server/app.ts'
import { HttpError } from '../../src/server/errors.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import type { LibraryFeature } from '../../src/server/library-routes.ts'
import { DEFAULT_SCHEDULE, fileLibraryStore, fileScheduleStore } from '../../src/server/library-store.ts'
import type { Scheduler } from '../../src/server/scheduler.ts'
import { makeRun } from './helpers.ts'

const jobs: JobManager = { start: vi.fn(), get: vi.fn(() => null), list: vi.fn(() => []) }
/** Wednesday 2026-12-02, 10:00 in Rome: the next default slots are 13:00 and 19:00. */
const NOW = new Date('2026-12-02T09:00:00Z')

describe('library routes', () => {
  let root: string
  let feature: LibraryFeature
  let sendNow: ReturnType<typeof vi.fn<Scheduler['sendNow']>>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-library-routes-'))
    await makeRun(root, 'run1')
    sendNow = vi.fn<Scheduler['sendNow']>()
    const scheduler: Scheduler = { tick: vi.fn(), sendNow, settle: vi.fn(), recover: vi.fn() }
    feature = {
      store: fileLibraryStore(join(root, '.picco')),
      schedule: fileScheduleStore(join(root, '.picco')),
      scheduler,
      isReady: async (key: ClipKey) => key.rank === 1,
      now: () => NOW,
    }
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const app = (withLibrary = true) =>
    createApp({ outputRoot: root, jobs, render: vi.fn(), logError: () => {}, ...(withLibrary && { library: feature }) })

  const queueClips = (...ranks: number[]) =>
    feature.store.update((lib) => ({
      ...lib,
      entries: ranks.reduce<readonly LibraryEntry[]>((entries, rank) => enqueue(entries, { runId: 'run1', rank }, NOW), lib.entries),
    }))

  const setState = (rank: number, patch: Partial<LibraryEntry>) =>
    feature.store.update((lib) => ({ ...lib, entries: updateEntry(lib.entries, { runId: 'run1', rank }, patch) }))

  it('answers 503 on the library routes when the library is off', async () => {
    const res = await request(app(false)).get('/api/library').expect(503)
    expect(res.body.success).toBe(false)
  })

  it('lists the queue with the planned slot of each ready clip, and the archive', async () => {
    await queueClips(1, 2)
    const res = await request(app()).get('/api/library').expect(200)
    const { queue, archive, sentLast24h, dailyLimit } = res.body.data
    expect(queue).toHaveLength(2)
    expect(queue[0]).toMatchObject({ rank: 1, ready: true, slot: '2026-12-02T12:00:00.000Z' })
    expect(queue[1]).toMatchObject({ rank: 2, ready: false, slot: null })
    expect(archive).toEqual([])
    expect(sentLast24h).toBe(0)
    expect(dailyLimit).toBe(5)
  })

  it('adds a clip to the queue when it is approved, and takes it out when unapproved', async () => {
    await request(app()).patch('/api/runs/run1/clips/2').send({ status: 'approved' }).expect(200)
    expect((await feature.store.load()).entries).toMatchObject([{ runId: 'run1', rank: 2, state: 'queued' }])
    await request(app()).patch('/api/runs/run1/clips/2').send({ status: 'rejected' }).expect(200)
    expect((await feature.store.load()).entries).toEqual([])
  })

  it('leaves the queue alone when only the caption changes', async () => {
    await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'Nuova didascalia' }).expect(200)
    expect((await feature.store.load()).entries).toEqual([])
  })

  it('moves a clip within the queue', async () => {
    await queueClips(1, 2, 3)
    await request(app()).patch('/api/library/run1/3').send({ position: 0 }).expect(200)
    const res = await request(app()).get('/api/library').expect(200)
    expect(res.body.data.queue.map((e: ClipKey) => e.rank)).toEqual([3, 1, 2])
  })

  it('puts a failed clip back in the queue', async () => {
    await queueClips(1)
    await setState(1, { state: 'failed', error: 'x' })
    const res = await request(app()).patch('/api/library/run1/1').send({ state: 'queued' }).expect(200)
    expect(res.body.data).toMatchObject({ rank: 1, state: 'queued', error: null })
  })

  it('marks a draft in the TikTok inbox as published', async () => {
    await queueClips(1)
    await setState(1, { state: 'inbox', sentAt: NOW.toISOString() })
    const res = await request(app()).patch('/api/library/run1/1').send({ published: true }).expect(200)
    expect(res.body.data).toMatchObject({ state: 'published', publishedAt: NOW.toISOString() })
  })

  it('marks a clip posted by Jarvis as published and moves it out of da-pubblicare', async () => {
    const posted = vi.fn(async () => {})
    feature = { ...feature, outbox: { sync: vi.fn(async () => null), posted } }
    await queueClips(1)
    await setState(1, { state: 'due', sentAt: NOW.toISOString() })
    const res = await request(app()).patch('/api/library/run1/1').send({ published: true }).expect(200)
    expect(res.body.data).toMatchObject({ state: 'published' })
    expect(posted).toHaveBeenCalledWith({ runId: 'run1', rank: 1 })
  })

  it('refreshes the export when a clip is rendered, approved or given a new caption', async () => {
    const sync = vi.fn(async () => null)
    feature = { ...feature, outbox: { sync, posted: vi.fn(async () => {}) } }
    await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'approved' }).expect(200)
    await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'nuova' }).expect(200)
    await request(app()).post('/api/runs/run1/clips/1/render').send({ layout: { kind: 'blur' }, start: 0, end: 10, subtitles: true }).expect(200)
    expect(sync).toHaveBeenCalledTimes(3)
    expect(sync).toHaveBeenLastCalledWith({ runId: 'run1', rank: 1 })
  })

  it('carries a new caption into a clip that is waiting to be posted, but not into published history', async () => {
    const card = (caption: string) => ({ runId: 'run1', rank: 1, streamer: 'x', caption, exportedAt: NOW.toISOString() })
    const sync = vi.fn(async (key: ClipKey) => card(`Nuova ${key.rank}`))
    feature = { ...feature, outbox: { sync, posted: vi.fn(async () => {}) } }
    await queueClips(1, 2)
    await setState(1, { state: 'due', caption: 'vecchia' })
    await setState(2, { state: 'published', caption: 'storica' })
    await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'Nuova 1' }).expect(200)
    await request(app()).patch('/api/runs/run1/clips/2').send({ caption: 'Nuova 2' }).expect(200)
    const entries = (await feature.store.load()).entries
    expect(entries.find((e) => e.rank === 1)?.caption).toBe('Nuova 1')
    expect(entries.find((e) => e.rank === 2)?.caption).toBe('storica')
  })

  it('refuses a change that does not fit the clip state', async () => {
    await queueClips(1)
    await request(app()).patch('/api/library/run1/1').send({ published: true }).expect(409)
    await request(app()).patch('/api/library/run1/1').send({ state: 'queued' }).expect(409)
  })

  it('answers 404 for a clip that is not in the library, and 400 for a bad body', async () => {
    await request(app()).patch('/api/library/run1/9').send({ position: 0 }).expect(404)
    await queueClips(1)
    await request(app()).patch('/api/library/run1/1').send({ position: -1 }).expect(400)
    await request(app()).patch('/api/library/run1/1').send({}).expect(400)
    await request(app()).patch('/api/library/run1/abc').send({ position: 0 }).expect(400)
  })

  it('sends a clip now through the scheduler', async () => {
    await queueClips(1)
    const [queued] = (await feature.store.load()).entries
    sendNow.mockResolvedValue({ ...(queued as LibraryEntry), state: 'sending' })
    const res = await request(app()).post('/api/library/run1/1/send').send({}).expect(200)
    expect(sendNow).toHaveBeenCalledWith({ runId: 'run1', rank: 1 })
    expect(res.body.data.state).toBe('sending')
  })

  it('passes on the reason a send now was refused', async () => {
    sendNow.mockRejectedValue(new HttpError(409, 'Un altro invio a TikTok è in corso'))
    const res = await request(app()).post('/api/library/run1/1/send').send({}).expect(409)
    expect(res.body.error).toMatch(/in corso/)
  })

  it('reads and saves the calendar, refusing an invalid one', async () => {
    const first = await request(app()).get('/api/schedule').expect(200)
    expect(first.body.data).toEqual(DEFAULT_SCHEDULE)
    const custom = { timezone: 'Europe/Rome', paused: true, slots: [{ days: ['sat'], time: '18:30' }] }
    await request(app()).put('/api/schedule').send(custom).expect(200)
    expect(await feature.schedule.load()).toEqual(custom)
    const bad = await request(app()).put('/api/schedule').send({ ...custom, slots: [{ days: ['sat'], time: '25:00' }] }).expect(400)
    expect(bad.body.error).toMatch(/HH:MM/)
  })
})
