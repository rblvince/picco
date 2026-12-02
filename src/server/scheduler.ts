/**
 * The publishing scheduler: on each tick it checks whether a calendar slot fell since the last look
 * and, if so, sends the first ready clip of the queue to the TikTok inbox through the publisher.
 * Outcomes are written to the library, so the record survives a restart.
 */
import { latestDueSlot } from '../core/calendar.ts'
import { queue, sameClip, sentWithin, updateEntry, type ClipKey, type LibraryEntry } from '../core/library.ts'
import { HttpError } from './errors.ts'
import { MAX_SLOTS_PER_DAY, type Library, type LibraryStore, type ScheduleStore } from './library-store.ts'
import type { Publisher, PublishJob } from './publisher.ts'
import { getRun } from './runs.ts'

const DAY_MS = 86_400_000
const INTERRUPTED = 'Invio interrotto perché il server è stato riavviato: controlla la inbox TikTok, poi rimetti la clip in coda se serve'

/** What one tick did, for logs and tests. */
export type TickOutcome = 'idle' | 'sent' | 'empty' | 'limit' | 'busy' | 'failed'

export interface SchedulerDeps {
  readonly library: LibraryStore
  readonly schedule: ScheduleStore
  readonly publisher: Pick<Publisher, 'start' | 'list'>
  /** Whether a clip can be sent now (cut, approved, rendered with subtitles). */
  readonly isReady: (key: ClipKey) => Promise<boolean>
  readonly now: () => Date
}

export interface Scheduler {
  tick(): Promise<TickOutcome>
  /** Sends a queued clip immediately, outside the calendar. */
  sendNow(key: ClipKey): Promise<LibraryEntry>
  /** Records the outcome of a finished send (publisher `onSettled`). */
  settle(job: PublishJob): Promise<void>
  /** At start-up: sends cut short by a restart can no longer be followed, so they are marked failed. */
  recover(): Promise<void>
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The default readiness check, against the run folder on disk. Any read error means "not ready". */
export function clipReady(outputRoot: string): (key: ClipKey) => Promise<boolean> {
  return async ({ runId, rank }) => {
    try {
      const clip = (await getRun(outputRoot, runId)).clips.find((c) => c.rank === rank)
      return Boolean(clip?.file && clip.status === 'approved' && clip.subtitles)
    } catch {
      return false
    }
  }
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  let ticking = false

  const isBusy = (): boolean => deps.publisher.list().some((job) => job.state === 'uploading' || job.state === 'processing')

  const markChecked = (now: Date): Promise<Library> =>
    deps.library.update((lib) => ({ ...lib, checkedAt: now.toISOString() }))

  /** Starts the upload, then records the clip as sending. A refused start leaves the library untouched. */
  const send = async (key: ClipKey): Promise<LibraryEntry> => {
    const job = await deps.publisher.start(key.runId, key.rank)
    const sentAt = deps.now().toISOString()
    const lib = await deps.library.update((current) => ({
      ...current,
      entries: updateEntry(current.entries, key, { state: 'sending', sentAt, caption: job.caption, publishId: null, error: null }),
    }))
    const entry = lib.entries.find((e) => sameClip(e, key))
    if (!entry) throw new HttpError(404, `Clip ${key.rank} of run ${key.runId} is not in the library`)
    return entry
  }

  const firstReady = async (entries: readonly LibraryEntry[]): Promise<LibraryEntry | null> => {
    for (const entry of queue(entries)) {
      if (await deps.isReady(entry)) return entry
    }
    return null
  }

  const check = async (): Promise<TickOutcome> => {
    const now = deps.now()
    const [lib, schedule] = await Promise.all([deps.library.load(), deps.schedule.load()])
    const due = lib.checkedAt ? latestDueSlot(schedule, new Date(lib.checkedAt), now) : null
    if (!due) {
      await markChecked(now)
      return 'idle'
    }
    // Another upload still running: keep the slot pending and look again on the next tick.
    if (isBusy()) return 'busy'
    if (sentWithin(lib.entries, now, DAY_MS) >= MAX_SLOTS_PER_DAY) {
      await markChecked(now)
      return 'limit'
    }
    const next = await firstReady(lib.entries)
    if (!next) {
      await markChecked(now)
      return 'empty'
    }
    try {
      await send(next)
      await markChecked(now)
      return 'sent'
    } catch (error: unknown) {
      await deps.library.update((current) => ({
        checkedAt: now.toISOString(),
        entries: updateEntry(current.entries, next, { state: 'failed', error: errorMessage(error) }),
      }))
      return 'failed'
    }
  }

  return {
    async tick() {
      if (ticking) return 'busy'
      ticking = true
      try {
        return await check()
      } finally {
        ticking = false
      }
    },

    async sendNow(key) {
      const lib = await deps.library.load()
      if (!queue(lib.entries).some((e) => sameClip(e, key))) {
        throw new HttpError(404, `Clip ${key.rank} of run ${key.runId} is not in the queue`)
      }
      return send(key)
    },

    async settle(job) {
      const key = { runId: job.runId, rank: job.rank }
      await deps.library.update((lib) => {
        const entry = lib.entries.find((e) => sameClip(e, key))
        if (entry?.state !== 'sending') return lib
        const patch =
          job.state === 'inbox'
            ? { state: 'inbox' as const, publishId: job.publishId, error: null }
            : { state: 'failed' as const, publishId: job.publishId, error: job.error ?? 'Invio non riuscito' }
        return { ...lib, entries: updateEntry(lib.entries, key, patch) }
      })
    },

    async recover() {
      await deps.library.update((lib) => ({
        ...lib,
        entries: lib.entries.map((e) => (e.state === 'sending' ? { ...e, state: 'failed', error: INTERRUPTED } : e)),
      }))
    },
  }
}

/** Runs `tick` every `intervalMs`; returns a stop function. Tick errors go to `logError`, never crash the server. */
export function runScheduler(scheduler: Scheduler, intervalMs: number, logError: (error: unknown) => void): () => void {
  const timer = setInterval(() => {
    scheduler.tick().catch(logError)
  }, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
