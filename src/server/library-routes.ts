/**
 * Library and calendar routes (spec 2026-12-02 §API), plus the hook that keeps the queue in step
 * with clip approval. Without the feature, every route answers 503.
 */
import express from 'express'
import { z } from 'zod'
import { nextSlots, type Schedule } from '../core/calendar.ts'
import {
  archive,
  dequeue,
  enqueue,
  moveInQueue,
  queue,
  requeue,
  sameClip,
  sentWithin,
  updateEntry,
  withSlots,
  type ClipKey,
  type LibraryEntry,
} from '../core/library.ts'
import { ok } from './envelope.ts'
import { HttpError } from './errors.ts'
import { MAX_SLOTS_PER_DAY, parseSchedule, type Library, type LibraryStore, type ScheduleStore } from './library-store.ts'
import type { Outbox } from './outbox.ts'
import type { Scheduler } from './scheduler.ts'
import { rankSchema } from './schemas.ts'

const DAY_MS = 86_400_000
const RUN_ID = z.string().min(1).max(128)
const OFF = 'Libreria non disponibile'

export interface LibraryFeature {
  readonly store: LibraryStore
  readonly schedule: ScheduleStore
  readonly scheduler: Scheduler
  readonly isReady: (key: ClipKey) => Promise<boolean>
  readonly now: () => Date
  /** The `da-pubblicare` folder Jarvis posts from; absent, nothing is exported. */
  readonly outbox?: Outbox
}

const changeSchema = z.union([
  z.object({ position: z.number().int().min(0) }).strict(),
  z.object({ state: z.literal('queued') }).strict(),
  z.object({ published: z.literal(true) }).strict(),
])
type Change = z.infer<typeof changeSchema>

/** A queued clip as the page shows it: whether it can go out, and when. */
export interface QueuedClip extends LibraryEntry {
  readonly ready: boolean
  readonly slot: string | null
}

export interface LibraryView {
  readonly queue: readonly QueuedClip[]
  readonly archive: readonly LibraryEntry[]
  readonly schedule: Schedule
  readonly sentLast24h: number
  readonly dailyLimit: number
}

/** Called after a clip's review status changes: approved joins the queue, anything else leaves it. */
export async function syncApproval(
  feature: LibraryFeature,
  key: ClipKey,
  status: 'pending' | 'approved' | 'rejected',
): Promise<void> {
  await feature.store.update((lib) => ({
    ...lib,
    entries: status === 'approved' ? enqueue(lib.entries, key, feature.now()) : dequeue(lib.entries, key),
  }))
}

/**
 * Called after a clip's caption is re-exported: a clip waiting to be posted takes the new caption,
 * so Jarvis posts what the editor shows. Sent or published entries keep the caption they went out with.
 */
export async function syncCaption(feature: LibraryFeature, key: ClipKey, caption: string): Promise<void> {
  await feature.store.update((lib) => {
    const entry = lib.entries.find((e) => sameClip(e, key))
    if (entry?.state !== 'due' || entry.caption === caption) return lib
    return { ...lib, entries: updateEntry(lib.entries, key, { caption }) }
  })
}

function applyChange(lib: Library, key: ClipKey, change: Change, now: Date): Library {
  const entry = lib.entries.find((e) => sameClip(e, key))
  if (!entry) throw new HttpError(404, `La clip ${key.rank} non è nella libreria`)
  if ('position' in change) {
    if (entry.state !== 'queued') throw new HttpError(409, 'Solo le clip in coda si possono spostare')
    return { ...lib, entries: moveInQueue(lib.entries, key, change.position) }
  }
  if ('state' in change) {
    if (entry.state !== 'failed') throw new HttpError(409, 'Solo un invio fallito si può rimettere in coda')
    return { ...lib, entries: requeue(lib.entries, key) }
  }
  if (entry.state !== 'inbox' && entry.state !== 'due') {
    throw new HttpError(409, 'Solo una clip già inviata o da postare si può segnare come pubblicata')
  }
  return { ...lib, entries: updateEntry(lib.entries, key, { state: 'published', publishedAt: now.toISOString() }) }
}

async function libraryView(feature: LibraryFeature): Promise<LibraryView> {
  const now = feature.now()
  const [lib, schedule] = await Promise.all([feature.store.load(), feature.schedule.load()])
  const queued = queue(lib.entries)
  const readiness = await Promise.all(queued.map((entry) => feature.isReady(entry)))
  const ready = new Set(queued.filter((_, i) => readiness[i]))
  const slots = schedule.paused ? [] : nextSlots(schedule, now, ready.size)
  const planned = withSlots(lib.entries, slots, (entry) => ready.has(entry)).map(({ entry, slot }) => ({
    ...entry,
    ready: ready.has(entry),
    slot: slot?.toISOString() ?? null,
  }))
  return {
    queue: planned,
    archive: archive(lib.entries),
    schedule,
    sentLast24h: sentWithin(lib.entries, now, DAY_MS),
    dailyLimit: MAX_SLOTS_PER_DAY,
  }
}

const clipKey = (params: Record<string, string>): ClipKey => ({
  runId: RUN_ID.parse(params.runId),
  rank: rankSchema.parse(params.rank),
})

export function libraryRouter(feature: LibraryFeature | undefined): express.Router {
  const router = express.Router()
  const need = (): LibraryFeature => {
    if (!feature) throw new HttpError(503, OFF)
    return feature
  }

  router.get('/api/library', async (_req, res) => ok(res, await libraryView(need())))

  router.patch('/api/library/:runId/:rank', async (req, res) => {
    const lib = need()
    const key = clipKey(req.params)
    const change = changeSchema.parse(req.body)
    const saved = await lib.store.update((current) => applyChange(current, key, change, lib.now()))
    if ('published' in change && lib.outbox) await lib.outbox.posted(key)
    ok(res, saved.entries.find((e) => sameClip(e, key)))
  })

  router.post('/api/library/:runId/:rank/send', async (req, res) => {
    ok(res, await need().scheduler.sendNow(clipKey(req.params)))
  })

  router.get('/api/schedule', async (_req, res) => ok(res, await need().schedule.load()))

  router.put('/api/schedule', async (req, res) => {
    const lib = need()
    const parsed = parseSchedule(req.body)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Calendario non valido')
    await lib.schedule.save(parsed.data)
    ok(res, parsed.data)
  })

  return router
}
