import { describe, expect, it } from 'vitest'
import { durationAdvice, selectClips } from '../src/core/clips.ts'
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

    expect(clip!.start).toBe(588)
    expect(clip!.end).toBeGreaterThanOrEqual(621)
    expect(clip!.score).toBe(10)
  })

  it('keeps default clips in the TikTok sweet spot of 15-35 seconds', () => {
    const clips = selectClips([peak(600, 603, 10), peak(1200, 1215, 8), peak(2000, 2300, 6)], base)

    for (const clip of clips) {
      expect(clip.end - clip.start).toBeGreaterThanOrEqual(15)
      expect(clip.end - clip.start).toBeLessThanOrEqual(35)
    }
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
      expect(clip.end - clip.start).toBeGreaterThanOrEqual(18)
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
    expect(selectClips([peak(5, 10, 3)], { durationSeconds: 15 })).toEqual([])
  })

  it('does not mutate the input peaks', () => {
    const peaks = Object.freeze([Object.freeze(peak(600, 610, 5))])

    expect(() => selectClips(peaks, base)).not.toThrow()
  })
})

describe('durationAdvice', () => {
  it('stays quiet inside the 15-35 second sweet spot', () => {
    expect(durationAdvice(15)).toBeNull()
    expect(durationAdvice(35)).toBeNull()
  })

  it('warns about clips that are too short or too long for TikTok', () => {
    expect(durationAdvice(9)).toMatch(/breve/)
    expect(durationAdvice(48)).toMatch(/lunga/)
  })
})
