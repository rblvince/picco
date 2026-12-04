import { describe, expect, it } from 'vitest'
import { bodyTimeline, coldOpenOf, proposeColdOpen, withColdOpen, withoutColdOpen } from '../../src/core/edl/cold-open.ts'
import { outputDuration } from '../../src/core/edl/evaluate.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { speechMap } from '../../src/core/speech.ts'
import type { Word } from '../../src/core/subtitles.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const BODY = makeProject(undefined, { segments: [seg('s1', 120, 135), seg('s2', 136, 150)] })
const SHOUT: Word[] = [
  { text: 'NO', start: 140, end: 140.4 },
  { text: 'NO!', start: 140.45, end: 141 },
]
const input = (words: readonly Word[], reactionAt: number | null = 140, peakAt = 142) => ({ map: speechMap(words, []), reactionAt, peakAt })

describe('proposeColdOpen', () => {
  it('takes the reaction from a breath before it to a breath after its last word', () => {
    expect(proposeColdOpen(BODY, input(SHOUT))).toEqual({ start: 139.7, end: 141.3 })
  })

  it('lasts at least 1.5 s when the reaction is a single short word', () => {
    expect(proposeColdOpen(BODY, input([{ text: 'NO', start: 140, end: 140.3 }]))).toEqual({ start: 139.7, end: 141.2 })
  })

  it('never runs past 3 s', () => {
    const rant: Word[] = Array.from({ length: 12 }, (_, i) => ({ text: 'no', start: 140 + i * 0.4, end: 140.3 + i * 0.4 }))
    expect(proposeColdOpen(BODY, input(rant))).toEqual({ start: 139.7, end: 142.7 })
  })

  it('falls back to the chat peak without a heard reaction', () => {
    expect(proposeColdOpen(BODY, input([], null, 144))).toEqual({ start: 143.7, end: 145.2 })
  })

  it('stays inside the shot it repeats', () => {
    expect(proposeColdOpen(BODY, input([], 149.5))).toEqual({ start: 148.5, end: 150 })
  })

  it('has nothing to repeat when the reaction was cut out', () => {
    expect(proposeColdOpen(BODY, input([], 135.5))).toBeNull()
  })

  it('looks past a cold open already in place', () => {
    const opened = withColdOpen(BODY, { start: 130, end: 132 })
    expect(proposeColdOpen(opened, input(SHOUT))).toEqual({ start: 139.7, end: 141.3 })
  })
})

describe('withColdOpen, coldOpenOf, withoutColdOpen', () => {
  it('plays the moment first, then the clip from the top', () => {
    const opened = withColdOpen(BODY, { start: 139.7, end: 141.3 })
    expect(opened.segments.map((s) => [s.id, s.source.start, s.source.end])).toEqual([
      ['s3', 139.7, 141.3],
      ['s1', 120, 135],
      ['s2', 136, 150],
    ])
    expect(outputDuration(opened)).toBeCloseTo(30.6, 6)
    expect(coldOpenOf(opened)).toEqual({ start: 139.7, end: 141.3 })
  })

  it('replaces the cold open instead of stacking a second one', () => {
    const twice = withColdOpen(withColdOpen(BODY, { start: 139.7, end: 141.3 }), { start: 125, end: 127 })
    expect(twice.segments.map((s) => s.source)).toEqual([{ start: 125, end: 127 }, ...BODY.segments.map((s) => s.source)])
  })

  it('reads no cold open in a plain or a merely reordered edit', () => {
    expect(coldOpenOf(BODY)).toBeNull()
    expect(coldOpenOf(makeProject(undefined, { segments: [seg('s2', 136, 150), seg('s1', 120, 135)] }))).toBeNull()
  })

  it('takes the cold open away, leaving the rest as it was', () => {
    const opened = withColdOpen(BODY, { start: 139.7, end: 141.3 })
    expect(withoutColdOpen(opened).segments).toEqual(BODY.segments)
    expect(withoutColdOpen(BODY)).toBe(BODY)
  })

  it('refuses a cold open outside the clip', () => {
    expect(() => withColdOpen(BODY, { start: 135.2, end: 135.8 })).toThrow(/cold open/i)
  })
})

describe('bodyTimeline', () => {
  it('is the whole edit from output 0 without a cold open', () => {
    expect(bodyTimeline(BODY)).toEqual({ open: 0, body: [{ start: 120, end: 135 }, { start: 136, end: 150 }] })
  })

  it('starts the clip proper where the cold open ends', () => {
    const timeline = bodyTimeline(withColdOpen(BODY, { start: 139.7, end: 141.3 }))
    expect(timeline.open).toBeCloseTo(1.6, 6)
    expect(timeline.body).toEqual([{ start: 120, end: 135 }, { start: 136, end: 150 }])
  })
})
