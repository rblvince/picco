/**
 * The clip library: approved clips waiting in a queue, and the archive of clips sent to TikTok.
 * Pure and immutable: every operation returns a new list.
 */

/** `due`: the slot came and the clip waits in `output/da-pubblicare/` for Jarvis to post it from the browser. */
export type EntryState = 'queued' | 'sending' | 'inbox' | 'due' | 'published' | 'failed'

export interface ClipKey {
  readonly runId: string
  readonly rank: number
}

export interface LibraryEntry extends ClipKey {
  readonly state: EntryState
  /** Order inside the queue; meaningful only while queued. */
  readonly position: number
  /** Caption sent with the clip, captured when it leaves the queue. */
  readonly caption: string | null
  readonly approvedAt: string
  readonly sentAt: string | null
  readonly publishId: string | null
  readonly publishedAt: string | null
  readonly error: string | null
}

export interface PlannedEntry {
  readonly entry: LibraryEntry
  /** The slot this clip will take, or null when it is not ready or no slot is left. */
  readonly slot: Date | null
}

export const sameClip = (a: ClipKey, b: ClipKey): boolean => a.runId === b.runId && a.rank === b.rank

const nextPosition = (entries: readonly LibraryEntry[]): number =>
  Math.max(-1, ...queue(entries).map((e) => e.position)) + 1

/** Queued clips in queue order. */
export function queue(entries: readonly LibraryEntry[]): LibraryEntry[] {
  return entries.filter((e) => e.state === 'queued').sort((a, b) => a.position - b.position)
}

/** Clips that left the queue (sending, sent, published, failed), newest first. */
export function archive(entries: readonly LibraryEntry[]): LibraryEntry[] {
  const when = (e: LibraryEntry): string => e.sentAt ?? e.approvedAt
  return entries.filter((e) => e.state !== 'queued').sort((a, b) => when(b).localeCompare(when(a)))
}

export function updateEntry(
  entries: readonly LibraryEntry[],
  key: ClipKey,
  patch: Partial<Omit<LibraryEntry, 'runId' | 'rank'>>,
): LibraryEntry[] {
  return entries.map((e) => (sameClip(e, key) ? { ...e, ...patch } : e))
}

/** Adds an approved clip at the end of the queue; a clip already in the library is left alone. */
export function enqueue(entries: readonly LibraryEntry[], key: ClipKey, now: Date): readonly LibraryEntry[] {
  if (entries.some((e) => sameClip(e, key))) return entries
  const added: LibraryEntry = {
    runId: key.runId,
    rank: key.rank,
    state: 'queued',
    position: nextPosition(entries),
    caption: null,
    approvedAt: now.toISOString(),
    sentAt: null,
    publishId: null,
    publishedAt: null,
    error: null,
  }
  return [...entries, added]
}

/** Takes a clip out of the queue; clips that already left it stay in the archive. */
export function dequeue(entries: readonly LibraryEntry[], key: ClipKey): LibraryEntry[] {
  return entries.filter((e) => !(sameClip(e, key) && e.state === 'queued'))
}

/** Moves a queued clip to `index` (clamped) and renumbers the queue from zero. */
export function moveInQueue(entries: readonly LibraryEntry[], key: ClipKey, index: number): readonly LibraryEntry[] {
  const ordered = queue(entries)
  const moving = ordered.find((e) => sameClip(e, key))
  if (!moving) return entries
  const rest = ordered.filter((e) => e !== moving)
  const at = Math.min(Math.max(0, Math.trunc(index)), rest.length)
  const reordered = [...rest.slice(0, at), moving, ...rest.slice(at)]
  const positions = new Map(reordered.map((e, i) => [e, i]))
  return entries.map((e) => {
    const position = positions.get(e)
    return position === undefined ? e : { ...e, position }
  })
}

/** Puts a failed clip back at the end of the queue. */
export function requeue(entries: readonly LibraryEntry[], key: ClipKey): readonly LibraryEntry[] {
  const target = entries.find((e) => sameClip(e, key))
  if (target?.state !== 'failed') return entries
  return updateEntry(entries, key, { state: 'queued', error: null, position: nextPosition(entries) })
}

/** Clips sent (or being sent) to TikTok within the window; failed sends do not count. */
export function sentWithin(entries: readonly LibraryEntry[], now: Date, windowMs: number): number {
  const since = now.getTime() - windowMs
  return entries.filter(
    (e) => e.state !== 'queued' && e.state !== 'failed' && e.sentAt !== null && Date.parse(e.sentAt) > since,
  ).length
}

/** The first queued clip that is ready to send. */
export function firstEligible(
  entries: readonly LibraryEntry[],
  isEligible: (entry: LibraryEntry) => boolean,
): LibraryEntry | null {
  return queue(entries).find(isEligible) ?? null
}

/** Pairs queued clips with upcoming slots in queue order; clips not ready are skipped by the slots. */
export function withSlots(
  entries: readonly LibraryEntry[],
  slots: readonly Date[],
  isEligible: (entry: LibraryEntry) => boolean,
): PlannedEntry[] {
  let next = 0
  return queue(entries).map((entry) => {
    if (!isEligible(entry)) return { entry, slot: null }
    const slot = slots[next] ?? null
    next += 1
    return { entry, slot }
  })
}
