import { describe, expect, it } from 'vitest'
import { selectClips } from '../src/core/clips.ts'
import type { Peak } from '../src/core/types.ts'

const peak = (start: number, end: number, score: number): Peak => ({
  start,
  end,
  peakAt: (start + end) / 2,
  score,
})

describe('selectClips', () => {
  const base = { durationSeconds: 3600 }

  it('starts the clip before the chat reaction and ends after it', () => {
    const [clip] = selectClips([peak(600, 615, 10)], base)

    expect(clip!.start).toBe(580)
    expect(clip!.end).toBeGreaterThanOrEqual(625)
    expect(clip!.score).toBe(10)
  })

  it('extends short moments to the minimum duration', () => {
    const [clip] = selectClips([peak(600, 605, 10)], {
      ...base,
      leadInSeconds: 5,
      tailSeconds: 5,
      minDurationSeconds: 30,
    })

    expect(clip!.end - clip!.start).toBe(30)
  })

  it('caps long moments at the maximum duration', () => {
    const [clip] = selectClips([peak(600, 800, 10)], { ...base, maxDurationSeconds: 60 })

    expect(clip!.end - clip!.start).toBe(60)
    expect(clip!.start).toBeLessThanOrEqual(700)
    expect(clip!.end).toBeGreaterThanOrEqual(700)
  })

  it('keeps clips inside the VOD bounds', () => {
    const clips = selectClips([peak(5, 10, 3), peak(3590, 3599, 5)], base)

    for (const clip of clips) {
      expect(clip.start).toBeGreaterThanOrEqual(0)
      expect(clip.end).toBeLessThanOrEqual(3600)
      expect(clip.end - clip.start).toBeGreaterThanOrEqual(30)
    }
  })

  it('never returns overlapping clips, keeping the higher score', () => {
    const clips = selectClips([peak(600, 610, 5), peak(620, 630, 9)], base)

    expect(clips).toHaveLength(1)
    expect(clips[0]!.score).toBe(9)
  })

  it('ranks by score and limits the number of clips', () => {
    const peaks = [peak(100, 110, 1), peak(500, 510, 7), peak(900, 910, 3), peak(1300, 1310, 5)]

    const scores = selectClips(peaks, { ...base, maxClips: 3 }).map((c) => c.score)

    expect(scores).toEqual([7, 5, 3])
  })

  it('returns nothing for a VOD shorter than the minimum clip', () => {
    expect(selectClips([peak(5, 10, 3)], { durationSeconds: 20 })).toEqual([])
  })

  it('does not mutate the input peaks', () => {
    const peaks = Object.freeze([Object.freeze(peak(600, 610, 5))])

    expect(() => selectClips(peaks, base)).not.toThrow()
  })
})
