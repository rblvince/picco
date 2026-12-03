import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { enqueue } from '../../src/core/library.ts'
import {
  DEFAULT_SCHEDULE,
  fileLibraryStore,
  fileScheduleStore,
  parseSchedule,
} from '../../src/server/library-store.ts'

const NOW = new Date('2026-12-02T12:00:00Z')

describe('fileLibraryStore', () => {
  let dir: string

  beforeEach(async () => {
    dir = join(await mkdtemp(join(tmpdir(), 'picco-library-')), '.picco')
  })

  afterEach(async () => {
    await rm(join(dir, '..'), { recursive: true, force: true })
  })

  it('starts empty when nothing is saved', async () => {
    expect(await fileLibraryStore(dir).load()).toEqual({ entries: [], checkedAt: null })
  })

  it('saves changes atomically and reads them back after a restart', async () => {
    await fileLibraryStore(dir).update((lib) => ({ ...lib, entries: enqueue(lib.entries, { runId: 'r1', rank: 2 }, NOW) }))

    const reloaded = await fileLibraryStore(dir).load()
    expect(reloaded.entries).toMatchObject([{ runId: 'r1', rank: 2, state: 'queued', position: 0 }])
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('runs concurrent updates one after the other, losing none', async () => {
    const store = fileLibraryStore(dir)
    await Promise.all(
      [1, 2, 3, 4].map((rank) =>
        store.update((lib) => ({ ...lib, entries: enqueue(lib.entries, { runId: 'r1', rank }, NOW) })),
      ),
    )
    expect((await store.load()).entries.map((e) => e.rank).sort()).toEqual([1, 2, 3, 4])
  })

  it('keeps the file untouched when an update throws', async () => {
    const store = fileLibraryStore(dir)
    await store.update((lib) => ({ ...lib, checkedAt: NOW.toISOString() }))
    await expect(store.update(() => { throw new Error('boom') })).rejects.toThrow('boom')
    expect((await store.load()).checkedAt).toBe(NOW.toISOString())
  })

  it('sets a damaged file aside under its own .bad name, reports it and starts over', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'library.json'), '{ not json')
    const damaged: string[] = []
    const store = fileLibraryStore(dir, (path) => damaged.push(path))

    expect(await store.load()).toEqual({ entries: [], checkedAt: null })
    await writeFile(join(dir, 'library.json'), '{ broken again')
    await store.load()
    const bad = (await readdir(dir)).filter((name) => /^library\.json\..+\.bad$/.test(name))
    expect(bad).toHaveLength(2)
    expect([...damaged].sort()).toEqual(bad.map((name) => join(dir, name)).sort())
  })
})

describe('parseSchedule', () => {
  it('accepts a valid weekly calendar', () => {
    const result = parseSchedule({ timezone: 'Europe/Rome', paused: false, slots: [{ days: ['mon', 'fri'], time: '09:05' }] })
    expect(result.success).toBe(true)
  })

  it.each([
    ['a time out of range', { slots: [{ days: ['mon'], time: '24:00' }] }],
    ['a malformed time', { slots: [{ days: ['mon'], time: '9:00' }] }],
    ['a slot without days', { slots: [{ days: [], time: '10:00' }] }],
    ['an unknown weekday', { slots: [{ days: ['lun'], time: '10:00' }] }],
    ['an unknown time zone', { timezone: 'Mars/Olympus' }],
    [
      'more than 5 slots on one day (the TikTok limit)',
      { slots: ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00'].map((time) => ({ days: ['tue'], time })) },
    ],
  ])('refuses %s', (_label, patch) => {
    const result = parseSchedule({ ...DEFAULT_SCHEDULE, ...patch })
    expect(result.success).toBe(false)
  })

  it('refuses the same time twice on one day', () => {
    const result = parseSchedule({
      ...DEFAULT_SCHEDULE,
      slots: [{ days: ['mon'], time: '10:00' }, { days: ['mon', 'tue'], time: '10:00' }],
    })
    expect(result.success).toBe(false)
  })
})

describe('fileScheduleStore', () => {
  let dir: string

  beforeEach(async () => {
    dir = join(await mkdtemp(join(tmpdir(), 'picco-schedule-')), '.picco')
  })

  afterEach(async () => {
    await rm(join(dir, '..'), { recursive: true, force: true })
  })

  it('gives the default calendar (13:00 and 19:00 every day) when nothing is saved', async () => {
    const schedule = await fileScheduleStore(dir).load()
    expect(schedule).toEqual(DEFAULT_SCHEDULE)
    expect(schedule.slots.map((slot) => slot.time)).toEqual(['13:00', '19:00'])
  })

  it('saves and reloads a calendar', async () => {
    const custom = { ...DEFAULT_SCHEDULE, paused: true, slots: [{ days: ['sat' as const], time: '18:30' }] }
    await fileScheduleStore(dir).save(custom)
    expect(await fileScheduleStore(dir).load()).toEqual(custom)
  })

  it('falls back to the default calendar, paused, when the file is damaged', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'schedule.json'), JSON.stringify({ slots: 'nope' }))
    expect(await fileScheduleStore(dir).load()).toEqual({ ...DEFAULT_SCHEDULE, paused: true })
    const [bad] = (await readdir(dir)).filter((name) => name.endsWith('.bad'))
    expect(await readFile(join(dir, bad ?? 'missing'), 'utf8')).toContain('nope')
  })

  it('stays paused on every later load after a damaged calendar', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'schedule.json'), '{broken')
    const store = fileScheduleStore(dir)
    await store.load()
    expect(await store.load()).toEqual({ ...DEFAULT_SCHEDULE, paused: true })
    expect(await fileScheduleStore(dir).load()).toEqual({ ...DEFAULT_SCHEDULE, paused: true })
  })
})
