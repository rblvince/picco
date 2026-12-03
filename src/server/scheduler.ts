/**
 * The publishing scheduler: on each tick it checks whether a calendar slot fell since the last look
 * and, if so, sends the first ready clip of the queue to the TikTok inbox through the publisher
 * (or, in handoff mode, marks it due for Jarvis to post from the browser).
 * Outcomes are written to the library, so the record survives a restart.
 */
import { latestDueSlot } from '../core/calendar.ts'
import { queue, sameClip, sentWithin, updateEntry, type ClipKey, type LibraryEntry } from '../core/library.ts'
import { HttpError } from './errors.ts'
import { MAX_SLOTS_PER_DAY, type Library, type LibraryStore, type ScheduleStore } from './library-store.ts'
import { PublisherBusyError, type Publisher, type PublishJob } from './publisher.ts'
import { getRun } from './runs.ts'

const DAY_MS = 86_400_000
/** A slot missed by more than this (the Mac was asleep, the server down) is dropped, not sent in the night. */
export const MAX_LATENESS_MS = 2 * 60 * 60 * 1000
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
  /**
   * Handoff mode: instead of calling TikTok, a due clip is refreshed in the outbox and marked `due`
   * for Jarvis to post from the browser. Returns the caption it was exported with, or null when the
   * export could not be made.
   */
  readonly handoff?: (key: ClipKey) => Promise<string | null>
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

  const notQueued = (key: ClipKey): HttpError => new HttpError(404, `Clip ${key.rank} of run ${key.runId} is not in the queue`)

  /** Reserves a queued clip as sending, so a running upload always has a record to settle. */
  const reserve = (key: ClipKey): Promise<Library> => {
    const sentAt = deps.now().toISOString()
    return deps.library.update((current) => {
      if (!queue(current.entries).some((e) => sameClip(e, key))) throw notQueued(key)
      return { ...current, entries: updateEntry(current.entries, key, { state: 'sending', sentAt, publishId: null, error: null }) }
    })
  }

  const release = (key: ClipKey): Promise<Library> =>
    deps.library.update((current) => ({ ...current, entries: updateEntry(current.entries, key, { state: 'queued', sentAt: null }) }))

  /** Hands a queued clip to Jarvis: fresh export in the outbox, then `due`. */
  const handOff = async (key: ClipKey, handoff: (key: ClipKey) => Promise<string | null>): Promise<LibraryEntry> => {
    const lib = await deps.library.load()
    if (!queue(lib.entries).some((e) => sameClip(e, key))) throw notQueued(key)
    const caption = await handoff(key)
    if (caption === null) throw new Error('Esportazione in da-pubblicare non riuscita: la clip non è pronta')
    const sentAt = deps.now().toISOString()
    // Re-checked inside the update: the clip may have been sent, published or un-approved during the export.
    const saved = await deps.library.update((current) => {
      if (!queue(current.entries).some((e) => sameClip(e, key))) throw notQueued(key)
      return { ...current, entries: updateEntry(current.entries, key, { state: 'due', sentAt, caption, publishId: null, error: null }) }
    })
    const entry = saved.entries.find((e) => sameClip(e, key))
    if (!entry) throw notQueued(key)
    return entry
  }

  /** Reserves the clip, then starts the upload; a refused start puts the clip back in the queue and rethrows. */
  const send = async (key: ClipKey): Promise<LibraryEntry> => {
    if (deps.handoff) return handOff(key, deps.handoff)
    await reserve(key)
    let job: PublishJob
    try {
      job = await deps.publisher.start(key.runId, key.rank)
    } catch (error: unknown) {
      await release(key)
      throw error
    }
    const lib = await deps.library.update((current) => ({ ...current, entries: updateEntry(current.entries, key, { caption: job.caption }) }))
    const entry = lib.entries.find((e) => sameClip(e, key))
    if (!entry) throw notQueued(key)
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
    if (!due || now.getTime() - due.getTime() > MAX_LATENESS_MS) {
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
    } catch (error: unknown) {
      // TikTok busy with another send: the slot and the clip wait for the next tick.
      if (error instanceof PublisherBusyError) return 'busy'
      await deps.library.update((current) => ({
        checkedAt: now.toISOString(),
        entries: updateEntry(current.entries, next, { state: 'failed', error: errorMessage(error) }),
      }))
      return 'failed'
    }
    // Outside the try: once the upload is running, a failed bookkeeping write must not mark the clip failed.
    await markChecked(now)
    return 'sent'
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

    sendNow: send,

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
