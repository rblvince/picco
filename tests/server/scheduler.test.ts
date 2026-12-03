import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Schedule } from '../../src/core/calendar.ts'
import { enqueue, type ClipKey, type LibraryEntry } from '../../src/core/library.ts'
import { HttpError } from '../../src/server/errors.ts'
import { fileLibraryStore, fileScheduleStore, type LibraryStore } from '../../src/server/library-store.ts'
import { PublisherBusyError, type PublishJob } from '../../src/server/publisher.ts'
import { updateClipEdit } from '../../src/server/runs.ts'
import { clipReady, createScheduler } from '../../src/server/scheduler.ts'
import { makeRun } from './helpers.ts'

const DAILY_13: Schedule = { timezone: 'Europe/Rome', paused: false, slots: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '13:00' }] }
/** 2026-12-02 13:00 Rome. */
const SLOT = new Date('2026-12-02T12:00:00Z')
const at = (offsetMs: number): Date => new Date(SLOT.getTime() + offsetMs)
const MINUTE = 60_000

const job = (key: ClipKey, patch: Partial<PublishJob> = {}): PublishJob => ({
  id: `job-${key.runId}-${key.rank}`,
  runId: key.runId,
  rank: key.rank,
  state: 'uploading',
  publishId: null,
  caption: `caption ${key.rank}`,
  error: null,
  startedAt: SLOT.toISOString(),
  finishedAt: null,
  ...patch,
})

function fakePublisher(initialFail?: Error) {
  const started: ClipKey[] = []
  let running: PublishJob[] = []
  let fail = initialFail
  let onStart: (key: ClipKey) => Promise<void> = async () => {}
  return {
    started,
    setRunning: (jobs: PublishJob[]) => { running = jobs },
    setFail: (error: Error | undefined) => { fail = error },
    setOnStart: (hook: (key: ClipKey) => Promise<void>) => { onStart = hook },
    publisher: {
      async start(runId: string, rank: number): Promise<PublishJob> {
        if (fail) throw fail
        started.push({ runId, rank })
        await onStart({ runId, rank })
        return job({ runId, rank })
      },
      list: () => running,
    },
  }
}

describe('scheduler', () => {
  let dir: string
  let library: LibraryStore
  let now: Date

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-scheduler-'))
    library = fileLibraryStore(dir)
    await fileScheduleStore(dir).save(DAILY_13)
    now = at(-10 * MINUTE)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function queueClips(...ranks: number[]): Promise<void> {
    await library.update((lib) => ({
      ...lib,
      entries: ranks.reduce<readonly LibraryEntry[]>((entries, rank) => enqueue(entries, { runId: 'r1', rank }, at(-60 * MINUTE)), lib.entries),
    }))
  }

  function setup(options: { ready?: (key: ClipKey) => boolean; fail?: Error; handoff?: (key: ClipKey) => Promise<string | null> } = {}) {
    const fake = fakePublisher(options.fail)
    const scheduler = createScheduler({
      library,
      schedule: fileScheduleStore(dir),
      publisher: fake.publisher,
      isReady: async (key) => options.ready?.(key) ?? true,
      now: () => now,
      ...(options.handoff && { handoff: options.handoff }),
    })
    return { scheduler, ...fake }
  }

  const entry = async (rank: number): Promise<LibraryEntry | undefined> =>
    (await library.load()).entries.find((e) => e.rank === rank)

  it('sends nothing on its first look, so old slots are never sent after an install', async () => {
    await queueClips(1)
    const { scheduler, started } = setup()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('idle')
    expect(started).toEqual([])
    expect((await library.load()).checkedAt).toBe(now.toISOString())
  })

  it('sends the first queued clip when its slot comes, and records it as sending', async () => {
    await queueClips(1, 2)
    const { scheduler, started } = setup()
    expect(await scheduler.tick()).toBe('idle')
    now = at(30_000)
    expect(await scheduler.tick()).toBe('sent')
    expect(started).toEqual([{ runId: 'r1', rank: 1 }])
    expect(await entry(1)).toMatchObject({ state: 'sending', sentAt: now.toISOString(), caption: 'caption 1' })
    expect(await entry(2)).toMatchObject({ state: 'queued' })
  })

  it('in handoff mode, marks the clip due for Jarvis instead of calling TikTok', async () => {
    await queueClips(1, 2)
    const { scheduler, started } = setup({ handoff: async (key) => `pronta ${key.rank}` })
    await scheduler.tick()
    now = at(30_000)
    expect(await scheduler.tick()).toBe('sent')
    expect(started).toEqual([])
    expect(await entry(1)).toMatchObject({ state: 'due', sentAt: now.toISOString(), caption: 'pronta 1' })
    expect(await entry(2)).toMatchObject({ state: 'queued' })
  })

  it('in handoff mode, marks the clip failed when its export is missing', async () => {
    await queueClips(1)
    const { scheduler } = setup({ handoff: async () => null })
    await scheduler.tick()
    now = at(30_000)
    expect(await scheduler.tick()).toBe('failed')
    expect(await entry(1)).toMatchObject({ state: 'failed' })
  })

  it('in handoff mode, leaves a clip alone if it left the queue during the export', async () => {
    await queueClips(1)
    const handoff = async (key: ClipKey): Promise<string> => {
      await library.update((current) => ({
        ...current,
        entries: current.entries.map((e) => (e.rank === key.rank ? { ...e, state: 'published' as const } : e)),
      }))
      return 'pronta'
    }
    const { scheduler } = setup({ handoff })
    await expect(scheduler.sendNow({ runId: 'r1', rank: 1 })).rejects.toMatchObject({ status: 404 })
    expect(await entry(1)).toMatchObject({ state: 'published' })
  })

  it('sends one clip only, even after sleeping through several slots', async () => {
    await queueClips(1, 2, 3)
    const { scheduler, started } = setup()
    await scheduler.tick()
    now = at(3 * 24 * 60 * MINUTE)
    expect(await scheduler.tick()).toBe('sent')
    expect(await scheduler.tick()).toBe('idle')
    expect(started).toHaveLength(1)
  })

  it('still sends a slot missed by less than two hours, but drops one missed by more', async () => {
    await queueClips(1)
    const late = setup()
    await late.scheduler.tick()
    now = at(90 * MINUTE)
    expect(await late.scheduler.tick()).toBe('sent')

    await queueClips(2)
    now = at(24 * 60 * MINUTE + 3 * 60 * MINUTE)
    expect(await late.scheduler.tick()).toBe('idle')
    expect(late.started).toEqual([{ runId: 'r1', rank: 1 }])
    expect(await entry(2)).toMatchObject({ state: 'queued' })
  })

  it('skips clips that are not ready and sends the next one', async () => {
    await queueClips(1, 2)
    const { scheduler, started } = setup({ ready: (key) => key.rank !== 1 })
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('sent')
    expect(started).toEqual([{ runId: 'r1', rank: 2 }])
    expect(await entry(1)).toMatchObject({ state: 'queued' })
  })

  it('reports an empty queue when no clip is ready', async () => {
    const { scheduler } = setup()
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('empty')
  })

  it('does nothing while the calendar is paused, and does not catch up afterwards', async () => {
    await queueClips(1)
    await fileScheduleStore(dir).save({ ...DAILY_13, paused: true })
    const { scheduler, started } = setup()
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('idle')
    await fileScheduleStore(dir).save(DAILY_13)
    now = at(2 * MINUTE)
    expect(await scheduler.tick()).toBe('idle')
    expect(started).toEqual([])
  })

  it('holds back when 5 clips already went out in the last 24 hours', async () => {
    await queueClips(1, 2, 3, 4, 5, 6)
    await library.update((lib) => ({
      ...lib,
      entries: lib.entries.map((e) => (e.rank <= 5 ? { ...e, state: 'inbox' as const, sentAt: at(-3 * 60 * MINUTE).toISOString() } : e)),
    }))
    const { scheduler, started } = setup()
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('limit')
    expect(started).toEqual([])
  })

  it('waits for the next tick when another send is still running', async () => {
    await queueClips(1)
    const { scheduler, started, setRunning } = setup()
    await scheduler.tick()
    setRunning([job({ runId: 'r9', rank: 1 }, { state: 'processing' })])
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('busy')
    setRunning([])
    now = at(2 * MINUTE)
    expect(await scheduler.tick()).toBe('sent')
    expect(started).toEqual([{ runId: 'r1', rank: 1 }])
  })

  it('keeps the slot and the clip when TikTok is busy starting another send, and retries on the next tick', async () => {
    await queueClips(1)
    const { scheduler, started, setFail } = setup({ fail: new PublisherBusyError() })
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('busy')
    expect(await entry(1)).toMatchObject({ state: 'queued', error: null, sentAt: null })
    setFail(undefined)
    now = at(2 * MINUTE)
    expect(await scheduler.tick()).toBe('sent')
    expect(started).toEqual([{ runId: 'r1', rank: 1 }])
  })

  it('records the clip as sending before the upload starts', async () => {
    await queueClips(1)
    const { scheduler, setOnStart } = setup()
    const seen: (string | undefined)[] = []
    setOnStart(async (key) => { seen.push((await entry(key.rank))?.state) })
    await scheduler.sendNow({ runId: 'r1', rank: 1 })
    expect(seen).toEqual(['sending'])
  })

  it('keeps the outcome of a send that settles before its start returns', async () => {
    await queueClips(1)
    const { scheduler, setOnStart } = setup()
    setOnStart((key) => scheduler.settle(job(key, { state: 'inbox', publishId: 'v_fast' })))
    await scheduler.sendNow({ runId: 'r1', rank: 1 })
    expect(await entry(1)).toMatchObject({ state: 'inbox', publishId: 'v_fast', caption: 'caption 1' })
  })

  it('marks the clip failed when the send cannot start, without retrying it', async () => {
    await queueClips(1)
    const { scheduler } = setup({ fail: new HttpError(401, 'TikTok non collegato') })
    await scheduler.tick()
    now = at(MINUTE)
    expect(await scheduler.tick()).toBe('failed')
    expect(await entry(1)).toMatchObject({ state: 'failed', error: 'TikTok non collegato', sentAt: null })
  })

  it('sends a queued clip now, outside the calendar', async () => {
    await queueClips(1, 2)
    const { scheduler, started } = setup()
    const sent = await scheduler.sendNow({ runId: 'r1', rank: 2 })
    expect(sent).toMatchObject({ rank: 2, state: 'sending' })
    expect(started).toEqual([{ runId: 'r1', rank: 2 }])
  })

  it('refuses to send now a clip that is not in the queue', async () => {
    const { scheduler } = setup()
    await expect(scheduler.sendNow({ runId: 'r1', rank: 7 })).rejects.toMatchObject({ status: 404 })
  })

  it('leaves the queue alone when a send now is refused', async () => {
    await queueClips(1)
    const { scheduler } = setup({ fail: new HttpError(401, 'TikTok non collegato') })
    await expect(scheduler.sendNow({ runId: 'r1', rank: 1 })).rejects.toMatchObject({ status: 401 })
    expect(await entry(1)).toMatchObject({ state: 'queued', error: null, sentAt: null })
  })

  it('records the outcome of a send: inbox with its publish id, or failed with the reason', async () => {
    await queueClips(1, 2)
    const { scheduler } = setup()
    await scheduler.sendNow({ runId: 'r1', rank: 1 })
    await scheduler.sendNow({ runId: 'r1', rank: 2 })
    await scheduler.settle(job({ runId: 'r1', rank: 1 }, { state: 'inbox', publishId: 'v_1' }))
    await scheduler.settle(job({ runId: 'r1', rank: 2 }, { state: 'failed', error: 'rifiutato' }))
    expect(await entry(1)).toMatchObject({ state: 'inbox', publishId: 'v_1', error: null })
    expect(await entry(2)).toMatchObject({ state: 'failed', error: 'rifiutato' })
  })

  it('ignores the outcome of a send that did not come from the library', async () => {
    const { scheduler } = setup()
    await scheduler.settle(job({ runId: 'r5', rank: 1 }, { state: 'inbox', publishId: 'v_5' }))
    expect((await library.load()).entries).toEqual([])
  })

  it('after a restart, marks sends that were cut short as failed so they can be checked', async () => {
    await queueClips(1)
    const { scheduler } = setup()
    await scheduler.sendNow({ runId: 'r1', rank: 1 })
    await scheduler.recover()
    expect(await entry(1)).toMatchObject({ state: 'failed', error: expect.stringMatching(/riavviato/) })
  })
})

describe('clipReady', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-ready-'))
    await makeRun(root, 'run1')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('is ready once the clip is cut, approved and rendered with subtitles', async () => {
    const ready = clipReady(root)
    expect(await ready({ runId: 'run1', rank: 1 })).toBe(false)
    await updateClipEdit(root, 'run1', 1, { status: 'approved' })
    expect(await ready({ runId: 'run1', rank: 1 })).toBe(false)
    await updateClipEdit(root, 'run1', 1, { status: 'approved', subtitles: true })
    expect(await ready({ runId: 'run1', rank: 1 })).toBe(true)
  })

  it('is not ready when the run or the clip is gone', async () => {
    const ready = clipReady(root)
    expect(await ready({ runId: 'missing', rank: 1 })).toBe(false)
    expect(await ready({ runId: 'run1', rank: 99 })).toBe(false)
  })
})
