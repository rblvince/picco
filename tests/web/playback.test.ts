import { describe, expect, it } from 'vitest'
import { clockAt, followsPlayhead, formatClock, mediaOf, playbackStep, playheadAtOutput, reverseLanding, vodAtOutput, vodOf, volumeOf } from '../../web/src/lib/editor/playback.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { cutsOf, makeProject } from '../edl/fixtures.ts'

/** Range 110–140 with 115–120 cut: 25 s of output. */
const project = makeProject(undefined, cutsOf([{ start: 115, end: 120 }]))

describe('playback', () => {
  it('maps proxy time to VOD time through the source start', () => {
    expect(vodOf(project, 12)).toBe(112)
    expect(mediaOf(project, 112)).toBe(12)
  })

  it('plays inside kept spans, jumps over cuts and from before the range, ends after it', () => {
    expect(playbackStep(project, 112)).toEqual({ kind: 'play', segment: 0 })
    expect(playbackStep(project, 116)).toEqual({ kind: 'seek', vod: 120, segment: 1 })
    expect(playbackStep(project, 105)).toEqual({ kind: 'seek', vod: 110, segment: 0 })
    expect(playbackStep(project, 140)).toEqual({ kind: 'end' })
  })

  it('lets the decoder land a hair before a span instead of seeking every frame', () => {
    expect(playbackStep(project, 119.99)).toEqual({ kind: 'play', segment: 1 })
  })

  it('shows output time on the clock, cuts removed', () => {
    expect(clockAt(project, 110)).toBe(0)
    expect(clockAt(project, 117)).toBe(5)
    expect(clockAt(project, 125)).toBe(10)
    expect(clockAt(project, 150)).toBe(25)
  })

  it('finds the VOD time of an output second, clamped into the clip', () => {
    expect(vodAtOutput(project, -1)).toBe(110)
    expect(vodAtOutput(project, 7)).toBe(122)
    expect(vodAtOutput(project, 25)).toBe(140)
    expect(vodAtOutput(project, 99)).toBe(140)
    expect(vodAtOutput(makeProject(undefined, { segments: [] }), 3)).toBe(100)
  })

  it('formats the clock as m:ss.d', () => {
    expect(formatClock(0)).toBe('0:00.0')
    expect(formatClock(7.25)).toBe('0:07.2')
    expect(formatClock(65.5)).toBe('1:05.5')
    expect(formatClock(-3)).toBe('0:00.0')
  })

  it('turns gain into element volume, capped at 1 and 0 when muted', () => {
    expect(volumeOf({ gainDb: 0, muted: false })).toBe(1)
    expect(volumeOf({ gainDb: -6, muted: false })).toBeCloseTo(0.501, 3)
    expect(volumeOf({ gainDb: 6, muted: false })).toBe(1)
    expect(volumeOf({ gainDb: 0, muted: true })).toBe(0)
  })

  it('plays backwards over cuts by landing at the end of the previous kept span', () => {
    expect(reverseLanding(project, 125)?.vod).toBe(125)
    expect(reverseLanding(project, 117)?.vod).toBe(115)
    expect(reverseLanding(project, 145)?.vod).toBe(140)
    expect(reverseLanding(project, 109)).toBeNull()
  })
})

describe('followsPlayhead', () => {
  it('follows a stopped playhead to the frame', () => {
    expect(followsPlayhead(10, 10.03, 0)).toBe(true)
    expect(followsPlayhead(10, 10.01, 0)).toBe(false)
  })

  it('re-seeks a playing source only a few times a second, never on every frame', () => {
    const frame = 1 / 30
    expect(followsPlayhead(10, 10 + frame, 1)).toBe(false)
    expect(followsPlayhead(10, 10 + 5 * frame, 1)).toBe(false)
    expect(followsPlayhead(10, 10.3, -2)).toBe(true)
  })
})

describe('playback of a cold open', () => {
  const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
  /** 132–134 first, then 110–120 and 125–134 again: 2 + 10 + 9 = 21 s. */
  const opened = makeProject(undefined, { segments: [seg('s3', 132, 134), seg('s1', 110, 120), seg('s2', 125, 134)] })

  it('starts on the cold open, not on the earliest moment', () => {
    expect(playheadAtOutput(opened, 0)).toEqual({ vod: 132, segment: 0 })
    expect(vodAtOutput(opened, 0)).toBe(132)
    expect(playheadAtOutput(opened, 3)).toEqual({ vod: 111, segment: 1 })
    expect(playheadAtOutput(opened, 13)).toEqual({ vod: 126, segment: 2 })
  })

  it('jumps back to the top when the cold open ends, and ends after the last segment', () => {
    expect(playbackStep(opened, 133, 0)).toEqual({ kind: 'play', segment: 0 })
    expect(playbackStep(opened, 134.01, 0)).toEqual({ kind: 'seek', vod: 110, segment: 1 })
    expect(playbackStep(opened, 120.01, 1)).toEqual({ kind: 'seek', vod: 125, segment: 2 })
    expect(playbackStep(opened, 134.01, 2)).toEqual({ kind: 'end' })
  })

  it('plays the second showing of a repeated moment in its own place', () => {
    expect(playbackStep(opened, 133, 2)).toEqual({ kind: 'play', segment: 2 })
    expect(clockAt(opened, 133, 2)).toBe(20)
    expect(clockAt(opened, 133, 0)).toBe(1)
  })

  it('finds the segment itself when the playhead was moved without one', () => {
    expect(playbackStep(opened, 112)).toEqual({ kind: 'play', segment: 1 })
    expect(playbackStep(opened, 122)).toEqual({ kind: 'seek', vod: 125, segment: 2 })
    expect(playbackStep(opened, 105)).toEqual({ kind: 'seek', vod: 110, segment: 1 })
  })

  it('plays a repeated moment the playhead was moved onto in the body, not again as the open', () => {
    expect(playbackStep(opened, 133)).toEqual({ kind: 'play', segment: 2 })
    expect(clockAt(opened, 133)).toBe(20)
  })

  it('plays on across a razor split even when the decoder overshoots it', () => {
    const split = makeProject(undefined, { segments: [seg('s1', 110, 115), seg('s2', 115, 120)] })
    expect(playbackStep(split, 115.04, 0)).toEqual({ kind: 'play', segment: 1 })
    expect(playbackStep(opened, 134.04, 0)).toEqual({ kind: 'seek', vod: 110, segment: 1 })
  })

  it('plays backwards in play order: from the top back onto the cold open, and stops before it', () => {
    expect(reverseLanding(opened, 112, 1)).toEqual({ vod: 112, segment: 1 })
    expect(reverseLanding(opened, 124.9, 2)).toEqual({ vod: 120, segment: 1 })
    expect(reverseLanding(opened, 109.9, 1)).toEqual({ vod: 134, segment: 0 })
    expect(reverseLanding(opened, 131.9, 0)).toBeNull()
  })
})
