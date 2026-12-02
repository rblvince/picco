import { describe, expect, it } from 'vitest'
import { clockAt, followsPlayhead, formatClock, mediaOf, playbackStep, reverseLanding, vodAtOutput, vodOf, volumeOf } from '../../web/src/lib/editor/playback.ts'
import { makeProject } from '../edl/fixtures.ts'

/** Range 110–140 with 115–120 cut: 25 s of output. */
const project = makeProject(undefined, { cuts: [{ start: 115, end: 120 }] })

describe('playback', () => {
  it('maps proxy time to VOD time through the source start', () => {
    expect(vodOf(project, 12)).toBe(112)
    expect(mediaOf(project, 112)).toBe(12)
  })

  it('plays inside kept spans, jumps over cuts and from before the range, ends after it', () => {
    expect(playbackStep(project, 112)).toEqual({ kind: 'play' })
    expect(playbackStep(project, 116)).toEqual({ kind: 'seek', vod: 120 })
    expect(playbackStep(project, 105)).toEqual({ kind: 'seek', vod: 110 })
    expect(playbackStep(project, 140)).toEqual({ kind: 'end' })
  })

  it('lets the decoder land a hair before a span instead of seeking every frame', () => {
    expect(playbackStep(project, 119.99)).toEqual({ kind: 'play' })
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
    expect(vodAtOutput(makeProject(undefined, { cuts: [{ start: 100, end: 160 }] }), 3)).toBe(110)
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
    expect(reverseLanding(project, 125)).toBe(125)
    expect(reverseLanding(project, 117)).toBe(115)
    expect(reverseLanding(project, 145)).toBe(140)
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
