/**
 * The clip library and the publishing calendar on disk, in `output/.picco/`. Writes are atomic
 * (tmp + rename) and queued per file; a file that no longer parses is set aside as `.bad` (and reported)
 * and the store starts over, so a hand edit gone wrong never blocks publishing.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { busiestDay, WEEKDAYS, type Schedule } from '../core/calendar.ts'
import type { LibraryEntry } from '../core/library.ts'
import { queued } from './runs.ts'

const LIBRARY_FILE = 'library.json'
const SCHEDULE_FILE = 'schedule.json'
/** TikTok allows at most 5 pending shares in any 24 hours per account. */
export const MAX_SLOTS_PER_DAY = 5

export interface Library {
  readonly entries: readonly LibraryEntry[]
  /** When the scheduler last looked for due slots; slots before it are never sent again. */
  readonly checkedAt: string | null
}

export interface LibraryStore {
  load(): Promise<Library>
  /** Applies `change` to the current library and saves the result, one update at a time. */
  update(change: (library: Library) => Library): Promise<Library>
}

export interface ScheduleStore {
  load(): Promise<Schedule>
  save(schedule: Schedule): Promise<void>
}

const EMPTY_LIBRARY: Library = { entries: [], checkedAt: null }

export const DEFAULT_SCHEDULE: Schedule = {
  timezone: 'Europe/Rome',
  paused: false,
  slots: [
    { days: [...WEEKDAYS], time: '13:00' },
    { days: [...WEEKDAYS], time: '19:00' },
  ],
}

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO date')

const entrySchema = z.object({
  runId: z.string().min(1),
  rank: z.number().int().positive(),
  state: z.enum(['queued', 'sending', 'inbox', 'due', 'published', 'failed']),
  position: z.number().int().min(0),
  caption: z.string().nullable(),
  approvedAt: isoDate,
  sentAt: isoDate.nullable(),
  publishId: z.string().nullable(),
  publishedAt: isoDate.nullable(),
  error: z.string().nullable(),
})

const librarySchema = z.object({ entries: z.array(entrySchema), checkedAt: isoDate.nullable() })

const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const slotSchema = z.object({
  days: z.array(z.enum(WEEKDAYS)).min(1, 'choose at least one day'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM'),
})

const scheduleSchema = z
  .object({
    timezone: z.string().refine(isTimeZone, 'unknown time zone'),
    paused: z.boolean(),
    slots: z.array(slotSchema).max(WEEKDAYS.length * MAX_SLOTS_PER_DAY),
  })
  .refine((schedule) => busiestDay(schedule) <= MAX_SLOTS_PER_DAY, {
    message: `at most ${MAX_SLOTS_PER_DAY} slots a day (TikTok limit)`,
    path: ['slots'],
  })
  .refine(
    (schedule) =>
      WEEKDAYS.every((day) => {
        const times = schedule.slots.filter((slot) => slot.days.includes(day)).map((slot) => slot.time)
        return new Set(times).size === times.length
      }),
    { message: 'the same time appears twice on one day', path: ['slots'] },
  )

/** Validates an untrusted calendar (API body or file). */
export function parseSchedule(input: unknown): z.ZodSafeParseResult<Schedule> {
  return scheduleSchema.safeParse(input)
}

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** Told where a damaged file was set aside, so the server can log it. */
export type OnDamaged = (setAsidePath: string) => void

export type JsonRead<T> = { readonly status: 'ok'; readonly data: T } | { readonly status: 'missing' } | { readonly status: 'damaged' }

/** Reads and validates a JSON file. A damaged one is renamed to its own `.bad` file, never overwriting an older one. */
export async function readJson<T>(
  path: string,
  parse: (input: unknown) => { success: boolean; data?: T },
  onDamaged: OnDamaged,
): Promise<JsonRead<T>> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error: unknown) {
    if (isMissing(error)) return { status: 'missing' }
    throw error
  }
  try {
    const parsed = parse(JSON.parse(text))
    if (parsed.success && parsed.data !== undefined) return { status: 'ok', data: parsed.data }
  } catch {
    // Not JSON: handled below like any other damaged file.
  }
  const setAside = `${path}.${Date.now()}-${randomBytes(3).toString('hex')}.bad`
  await rename(path, setAside)
  onDamaged(setAside)
  return { status: 'damaged' }
}

export async function writeJson(dir: string, path: string, value: unknown): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2))
    await rename(tmp, path)
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  }
}

const ignoreDamaged: OnDamaged = () => {}

export function fileLibraryStore(dir: string, onDamaged: OnDamaged = ignoreDamaged): LibraryStore {
  const path = join(dir, LIBRARY_FILE)
  const load = async (): Promise<Library> => {
    const read = await readJson(path, (input) => librarySchema.safeParse(input), onDamaged)
    return read.status === 'ok' ? read.data : EMPTY_LIBRARY
  }
  return {
    load: () => queued(path, load),
    update: (change) =>
      queued(path, async () => {
        const next = change(await load())
        await writeJson(dir, path, next)
        return next
      }),
  }
}

/** A missing calendar starts with the default; a damaged one too, but paused, so nothing goes out on slots nobody chose. */
export function fileScheduleStore(dir: string, onDamaged: OnDamaged = ignoreDamaged): ScheduleStore {
  const path = join(dir, SCHEDULE_FILE)
  const load = async (): Promise<Schedule> => {
    const read = await readJson(path, parseSchedule, onDamaged)
    if (read.status === 'ok') return read.data
    if (read.status === 'missing') return DEFAULT_SCHEDULE
    // Written back so the pause survives the next load instead of falling to the unpaused default.
    const paused = { ...DEFAULT_SCHEDULE, paused: true }
    await writeJson(dir, path, paused)
    return paused
  }
  return {
    load: () => queued(path, load),
    save: (schedule) => queued(path, () => writeJson(dir, path, schedule)),
  }
}
