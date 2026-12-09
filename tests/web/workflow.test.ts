import { describe, expect, it } from 'vitest'
import type { PublishJob, RunClip } from '../../web/src/lib/api.ts'
import { formatPrecise } from '../../web/src/lib/format.ts'
import { clipHref, parseRoute } from '../../web/src/lib/route.ts'
import {
  clipFlags,
  currentStep,
  houseEditing,
  latestJobs,
  neighbour,
  runProgress,
  shortcut,
  stepAvailable,
  toggleReason,
} from '../../web/src/lib/workflow.ts'

const clip = (overrides: Partial<RunClip> = {}): RunClip => ({
  rank: 1,
  start: 100,
  end: 130,
  peakAt: 115,
  score: 4.2,
  sourceStart: 90,
  sourceEnd: 140,
  status: 'pending',
  layout: { kind: 'blur' },
  subtitles: false,
  cuts: [],
  caption: null,
  reasons: [],
  file: 'clip-01.mp4',
  sourceFile: 'source-01.mp4',
  version: 1,
  ...overrides,
})

const job = (overrides: Partial<PublishJob> = {}): PublishJob => ({
  id: 'p1',
  runId: 'run1',
  rank: 1,
  state: 'inbox',
  publishId: null,
  caption: 'ciao',
  error: null,
  startedAt: '2026-12-01T10:00:00.000Z',
  finishedAt: null,
  ...overrides,
})

describe('clip routes', () => {
  it('reads the followed clip from the hash', () => {
    expect(parseRoute('#/runs/run1/clips/3')).toEqual({ page: 'run', id: 'run1', clip: 3 })
    expect(parseRoute('#/runs/run1')).toEqual({ page: 'run', id: 'run1', clip: null })
  })

  it('ignores clip numbers that are not positive integers', () => {
    expect(parseRoute('#/runs/run1/clips/0')).toEqual({ page: 'home' })
    expect(parseRoute('#/runs/run1/clips/x')).toEqual({ page: 'home' })
  })

  it('builds clip links', () => {
    expect(clipHref('run1', 4)).toBe('#/runs/run1/clips/4')
  })
})

describe('formatPrecise', () => {
  it('keeps half seconds for trimming', () => {
    expect(formatPrecise(83.5)).toBe('1:23.5')
    expect(formatPrecise(3600)).toBe('1:00:00.0')
  })
})

describe('clipFlags', () => {
  it('derives the four status lights', () => {
    expect(clipFlags(clip(), null)).toEqual({ approved: false, subtitled: false, captioned: false, sent: false })
    expect(clipFlags(clip({ status: 'approved', subtitles: true, caption: 'x' }), job())).toEqual({
      approved: true,
      subtitled: true,
      captioned: true,
      sent: true,
    })
  })

  it('counts a send as done only once TikTok holds the draft', () => {
    expect(clipFlags(clip(), job({ state: 'processing' })).sent).toBe(false)
  })
})

describe('currentStep', () => {
  it('starts at review until the clip is approved', () => {
    expect(currentStep(clip())).toBe('review')
    expect(currentStep(clip({ status: 'rejected' }))).toBe('review')
  })

  it('asks for a subtitled render before publishing', () => {
    expect(currentStep(clip({ status: 'approved' }))).toBe('trim')
    expect(currentStep(clip({ status: 'approved', subtitles: true }))).toBe('publish')
  })

  it('stays on review while the house style is editing the approved clip', () => {
    expect(currentStep(clip({ status: 'approved', editing: 'queued' }))).toBe('review')
    expect(currentStep(clip({ status: 'approved', editing: 'editing' }))).toBe('review')
  })

  it('offers the retouch step when the automatic edit failed', () => {
    expect(currentStep(clip({ status: 'approved', editing: 'failed' }))).toBe('trim')
  })

  it('stays on review for analysis-only clips', () => {
    expect(currentStep(clip({ status: 'approved', file: null }))).toBe('review')
  })
})

describe('stepAvailable', () => {
  it('opens trim with a file and publish only for approved files', () => {
    expect(stepAvailable('review', clip({ file: null }))).toBe(true)
    expect(stepAvailable('trim', clip({ file: null }))).toBe(false)
    expect(stepAvailable('trim', clip())).toBe(true)
    expect(stepAvailable('publish', clip())).toBe(false)
    expect(stepAvailable('publish', clip({ status: 'approved' }))).toBe(true)
  })
})

describe('neighbour', () => {
  const ranks = [1, 2, 5]

  it('moves through the list without wrapping', () => {
    expect(neighbour(ranks, 2, 1)).toBe(5)
    expect(neighbour(ranks, 2, -1)).toBe(1)
    expect(neighbour(ranks, 5, 1)).toBeNull()
    expect(neighbour(ranks, 1, -1)).toBeNull()
  })

  it('returns null for an unknown rank', () => {
    expect(neighbour(ranks, 9, 1)).toBeNull()
  })
})

describe('latestJobs', () => {
  it('keeps the most recent send per clip of this run', () => {
    const jobs = [
      job({ id: 'a', rank: 1, state: 'failed', startedAt: '2026-12-01T10:00:00.000Z' }),
      job({ id: 'b', rank: 1, state: 'inbox', startedAt: '2026-12-01T11:00:00.000Z' }),
      job({ id: 'c', rank: 2, runId: 'other' }),
    ]
    const latest = latestJobs(jobs, 'run1')
    expect(latest[1]?.id).toBe('b')
    expect(latest[2]).toBeUndefined()
  })
})

describe('runProgress', () => {
  it('counts approved and sent clips', () => {
    const clips = [clip({ rank: 1, status: 'approved' }), clip({ rank: 2 }), clip({ rank: 3, status: 'approved' })]
    expect(runProgress(clips, { 1: job() })).toEqual({ total: 3, approved: 2, sent: 1 })
  })
})

describe('shortcut', () => {
  it('maps review keys', () => {
    expect(shortcut('j')).toEqual({ kind: 'next' })
    expect(shortcut('K')).toEqual({ kind: 'prev' })
    expect(shortcut('a')).toEqual({ kind: 'approve' })
    expect(shortcut('x')).toEqual({ kind: 'reject' })
  })

  it('ignores everything else, arrows included: trimming lives in the editor now', () => {
    expect(shortcut('q')).toBeNull()
    expect(shortcut('ArrowLeft')).toBeNull()
    expect(shortcut('ArrowRight')).toBeNull()
  })

  it('maps 1–7 to the reject reasons, in chip order', () => {
    expect(shortcut('1')).toEqual({ kind: 'reason', reason: 'nothing-happens' })
    expect(shortcut('7')).toEqual({ kind: 'reason', reason: 'other' })
    expect(shortcut('0')).toBeNull()
    expect(shortcut('8')).toBeNull()
  })
})

describe('toggleReason', () => {
  it('adds a reason, and removes it when chosen again', () => {
    expect(toggleReason([], 'duplicate')).toEqual(['duplicate'])
    expect(toggleReason(['duplicate', 'weak-audio'], 'duplicate')).toEqual(['weak-audio'])
  })

  it('keeps at most three, dropping the oldest', () => {
    expect(toggleReason(['duplicate', 'weak-audio', 'off-topic'], 'other')).toEqual(['weak-audio', 'off-topic', 'other'])
  })
})

describe('houseEditing', () => {
  it('is true while the clip waits for or goes through the house edit', () => {
    expect(houseEditing(clip({ editing: 'queued' }))).toBe(true)
    expect(houseEditing(clip({ editing: 'editing' }))).toBe(true)
  })

  it('is false when nothing is pending or the edit failed', () => {
    expect(houseEditing(clip())).toBe(false)
    expect(houseEditing(clip({ editing: null }))).toBe(false)
    expect(houseEditing(clip({ editing: 'failed' }))).toBe(false)
  })
})
