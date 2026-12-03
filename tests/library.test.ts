import { describe, expect, it } from 'vitest'
import {
  archive,
  dequeue,
  enqueue,
  firstEligible,
  moveInQueue,
  queue,
  requeue,
  sentWithin,
  updateEntry,
  withSlots,
  type LibraryEntry,
} from '../src/core/library.ts'

const NOW = new Date('2026-12-02T12:00:00Z')
const HOUR = 3_600_000

const entry = (rank: number, overrides: Partial<LibraryEntry> = {}): LibraryEntry => ({
  runId: 'r1',
  rank,
  state: 'queued',
  position: rank,
  caption: null,
  approvedAt: '2026-12-01T10:00:00.000Z',
  sentAt: null,
  publishId: null,
  publishedAt: null,
  error: null,
  ...overrides,
})

const ranks = (entries: readonly LibraryEntry[]): number[] => entries.map((e) => e.rank)

describe('enqueue', () => {
  it('adds an approved clip at the end of the queue', () => {
    const entries = [entry(1, { position: 0 }), entry(2, { position: 4 })]
    const next = enqueue(entries, { runId: 'r2', rank: 1 }, NOW)
    expect(ranks(queue(next))).toEqual([1, 2, 1])
    expect(next.at(-1)).toMatchObject({ runId: 'r2', rank: 1, state: 'queued', position: 5, approvedAt: NOW.toISOString() })
    expect(entries).toHaveLength(2)
  })

  it('leaves a clip already in the library where it is, sent or queued', () => {
    const entries = [entry(1), entry(2, { state: 'inbox', position: 0 })]
    expect(enqueue(entries, { runId: 'r1', rank: 1 }, NOW)).toBe(entries)
    expect(enqueue(entries, { runId: 'r1', rank: 2 }, NOW)).toBe(entries)
  })
})

describe('dequeue', () => {
  it('removes a queued clip', () => {
    expect(ranks(dequeue([entry(1), entry(2)], { runId: 'r1', rank: 1 }))).toEqual([2])
  })

  it('keeps clips that were already sent in the archive', () => {
    const entries = [entry(1, { state: 'inbox' })]
    expect(dequeue(entries, { runId: 'r1', rank: 1 })).toEqual(entries)
  })
})

describe('moveInQueue', () => {
  it('moves a clip and renumbers the queue', () => {
    const entries = [entry(1, { position: 0 }), entry(2, { position: 1 }), entry(3, { position: 2 }), entry(9, { state: 'inbox' })]
    const next = moveInQueue(entries, { runId: 'r1', rank: 3 }, 0)
    expect(ranks(queue(next))).toEqual([3, 1, 2])
    expect(queue(next).map((e) => e.position)).toEqual([0, 1, 2])
    expect(next.find((e) => e.rank === 9)?.state).toBe('inbox')
  })

  it('clamps an index past the end', () => {
    const entries = [entry(1, { position: 0 }), entry(2, { position: 1 })]
    expect(ranks(queue(moveInQueue(entries, { runId: 'r1', rank: 1 }, 99)))).toEqual([2, 1])
  })

  it('ignores a clip that is not queued', () => {
    const entries = [entry(1, { state: 'failed' })]
    expect(moveInQueue(entries, { runId: 'r1', rank: 1 }, 0)).toBe(entries)
  })
})

describe('requeue', () => {
  it('puts a failed clip back at the end of the queue, clearing the error', () => {
    const entries = [entry(1, { position: 3 }), entry(2, { state: 'failed', error: 'boom', position: 0 })]
    const next = requeue(entries, { runId: 'r1', rank: 2 })
    expect(ranks(queue(next))).toEqual([1, 2])
    expect(next.find((e) => e.rank === 2)).toMatchObject({ state: 'queued', error: null, position: 4 })
  })

  it('does not requeue a clip that is in the TikTok inbox', () => {
    const entries = [entry(1, { state: 'inbox' })]
    expect(requeue(entries, { runId: 'r1', rank: 1 })).toBe(entries)
  })
})

describe('sentWithin', () => {
  it('counts the clips sent or being sent in the last 24 hours', () => {
    const entries = [
      entry(1, { state: 'inbox', sentAt: new Date(NOW.getTime() - 2 * HOUR).toISOString() }),
      entry(2, { state: 'published', sentAt: new Date(NOW.getTime() - 23 * HOUR).toISOString() }),
      entry(3, { state: 'failed', sentAt: new Date(NOW.getTime() - HOUR).toISOString() }),
      entry(4, { state: 'inbox', sentAt: new Date(NOW.getTime() - 25 * HOUR).toISOString() }),
      entry(5),
      entry(6, { state: 'sending', sentAt: new Date(NOW.getTime() - 60_000).toISOString() }),
    ]
    expect(sentWithin(entries, NOW, 24 * HOUR)).toBe(3)
  })
})

describe('firstEligible', () => {
  it('takes the first queued clip that is ready, skipping the rest', () => {
    const entries = [entry(1, { position: 0 }), entry(2, { position: 1 }), entry(3, { position: 2 })]
    expect(firstEligible(entries, (e) => e.rank !== 1)?.rank).toBe(2)
    expect(firstEligible(entries, () => false)).toBeNull()
  })
})

describe('withSlots', () => {
  it('gives each ready clip the next slot in queue order; a clip not ready gets none', () => {
    const slots = [new Date('2026-12-02T18:00:00Z'), new Date('2026-12-03T12:00:00Z')]
    const entries = [entry(1, { position: 0 }), entry(2, { position: 1 }), entry(3, { position: 2 }), entry(4, { position: 3 })]
    const planned = withSlots(entries, slots, (e) => e.rank !== 2)
    expect(planned.map((p) => [p.entry.rank, p.slot?.toISOString() ?? null])).toEqual([
      [1, '2026-12-02T18:00:00.000Z'],
      [2, null],
      [3, '2026-12-03T12:00:00.000Z'],
      [4, null],
    ])
  })
})

describe('archive', () => {
  it('lists clips out of the queue, newest first', () => {
    const entries = [
      entry(1, { state: 'inbox', sentAt: '2026-12-01T12:00:00.000Z' }),
      entry(2),
      entry(3, { state: 'published', sentAt: '2026-12-02T12:00:00.000Z' }),
      entry(4, { state: 'failed', sentAt: '2026-11-30T12:00:00.000Z' }),
    ]
    expect(ranks(archive(entries))).toEqual([3, 1, 4])
  })
})

describe('updateEntry', () => {
  it('changes one clip and leaves the others and the input alone', () => {
    const entries = [entry(1), entry(2)]
    const next = updateEntry(entries, { runId: 'r1', rank: 2 }, { state: 'sending' })
    expect(next.map((e) => e.state)).toEqual(['queued', 'sending'])
    expect(entries[1]?.state).toBe('queued')
  })
})
