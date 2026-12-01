import { describe, expect, it } from 'vitest'
import type { PublishJob, RunClip } from '../../web/src/lib/api.ts'
import { formatPrecise } from '../../web/src/lib/format.ts'
import { clipHref, parseRoute } from '../../web/src/lib/route.ts'
import {
  clipFlags,
  currentStep,
  latestJobs,
  neighbour,
  nudgeRange,
  rangePercent,
  runProgress,
  shortcut,
  stepAvailable,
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

describe('nudgeRange', () => {
  const limits = { min: 90, max: 140, minLength: 5 }

  it('moves one handle by the step', () => {
    expect(nudgeRange({ start: 100, end: 130 }, 'start', -0.5, limits)).toEqual({ start: 99.5, end: 130 })
    expect(nudgeRange({ start: 100, end: 130 }, 'end', 0.5, limits)).toEqual({ start: 100, end: 130.5 })
  })

  it('clamps to the source and keeps the minimum length', () => {
    expect(nudgeRange({ start: 90, end: 130 }, 'start', -0.5, limits)).toEqual({ start: 90, end: 130 })
    expect(nudgeRange({ start: 100, end: 140 }, 'end', 0.5, limits)).toEqual({ start: 100, end: 140 })
    expect(nudgeRange({ start: 124.8, end: 130 }, 'start', 0.5, limits)).toEqual({ start: 125, end: 130 })
    expect(nudgeRange({ start: 100, end: 105 }, 'end', -0.5, limits)).toEqual({ start: 100, end: 105 })
  })
})

describe('rangePercent', () => {
  it('places a time on the source track', () => {
    expect(rangePercent(115, 90, 140)).toBe(50)
    expect(rangePercent(80, 90, 140)).toBe(0)
    expect(rangePercent(115, 90, 90)).toBe(0)
  })
})

describe('shortcut', () => {
  it('maps review keys', () => {
    expect(shortcut('j', false)).toEqual({ kind: 'next' })
    expect(shortcut('K', false)).toEqual({ kind: 'prev' })
    expect(shortcut('a', false)).toEqual({ kind: 'approve' })
    expect(shortcut('x', false)).toEqual({ kind: 'reject' })
  })

  it('maps arrows to trim nudges, Shift for the end handle', () => {
    expect(shortcut('ArrowLeft', false)).toEqual({ kind: 'nudge', handle: 'start', delta: -0.5 })
    expect(shortcut('ArrowRight', true)).toEqual({ kind: 'nudge', handle: 'end', delta: 0.5 })
  })

  it('ignores everything else', () => {
    expect(shortcut('q', false)).toBeNull()
  })
})
