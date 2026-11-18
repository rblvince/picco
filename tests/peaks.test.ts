import { describe, expect, it } from 'vitest'
import { bucketize, detectPeaks } from '../src/core/peaks.ts'
import { syntheticChat } from './fixtures.ts'

describe('bucketize', () => {
  it('counts messages, unique users and hype per fixed window', () => {
    const messages = [
      { offsetSeconds: 0.5, userId: 'a', text: 'hi' },
      { offsetSeconds: 1, userId: 'a', text: 'KEKW' },
      { offsetSeconds: 4.9, userId: 'b', text: 'hey' },
      { offsetSeconds: 5, userId: 'c', text: 'POG' },
    ]

    const buckets = bucketize(messages, { bucketSeconds: 5, durationSeconds: 15 })

    expect(buckets).toEqual([
      { start: 0, messages: 3, uniqueUsers: 2, hype: 1 },
      { start: 5, messages: 1, uniqueUsers: 1, hype: 1 },
      { start: 10, messages: 0, uniqueUsers: 0, hype: 0 },
    ])
  })

  it('ignores messages outside the VOD duration', () => {
    const messages = [
      { offsetSeconds: -1, userId: 'a', text: 'hi' },
      { offsetSeconds: 20, userId: 'a', text: 'hi' },
    ]

    const buckets = bucketize(messages, { bucketSeconds: 5, durationSeconds: 10 })

    expect(buckets.every((b) => b.messages === 0)).toBe(true)
  })

  it('rejects a non-positive bucket size', () => {
    expect(() => bucketize([], { bucketSeconds: 0, durationSeconds: 10 })).toThrow(/bucketSeconds/)
  })
})

describe('detectPeaks', () => {
  const bucketSeconds = 5

  it('finds a single chat burst against steady background chatter', () => {
    const chat = syntheticChat({
      durationSeconds: 1200,
      baselinePerSecond: 1,
      bursts: [{ at: 600, seconds: 15, perSecond: 8 }],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 1200 })

    const peaks = detectPeaks(buckets, { bucketSeconds })

    expect(peaks).toHaveLength(1)
    expect(peaks[0]?.start).toBe(600)
    expect(peaks[0]?.end).toBe(615)
    expect(peaks[0]?.peakAt).toBeGreaterThanOrEqual(600)
    expect(peaks[0]?.peakAt).toBeLessThanOrEqual(615)
    expect(peaks[0]?.score).toBeGreaterThan(0)
  })

  it('returns no peaks for a uniformly busy chat', () => {
    const chat = syntheticChat({ durationSeconds: 1200, baselinePerSecond: 10, baselineUsers: 200 })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 1200 })

    expect(detectPeaks(buckets, { bucketSeconds })).toEqual([])
  })

  it('ignores tiny bursts in a nearly empty chat', () => {
    const chat = syntheticChat({
      durationSeconds: 600,
      baselinePerSecond: 0,
      bursts: [{ at: 300, seconds: 2, perSecond: 2, users: 3 }],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 600 })

    expect(detectPeaks(buckets, { bucketSeconds })).toEqual([])
  })

  it('does not count a single spammer as a peak', () => {
    const chat = syntheticChat({
      durationSeconds: 1200,
      baselinePerSecond: 1,
      bursts: [{ at: 600, seconds: 15, perSecond: 10, users: 1, text: 'spam spam' }],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 1200 })

    expect(detectPeaks(buckets, { bucketSeconds })).toEqual([])
  })

  it('scores hype-heavy bursts above plain bursts of equal volume', () => {
    const chat = syntheticChat({
      durationSeconds: 1800,
      baselinePerSecond: 1,
      bursts: [
        { at: 500, seconds: 15, perSecond: 6, text: 'what is happening' },
        { at: 1200, seconds: 15, perSecond: 6, text: 'KEKW OMEGALUL' },
      ],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 1800 })

    const peaks = detectPeaks(buckets, { bucketSeconds })

    expect(peaks).toHaveLength(2)
    const [plain, hype] = peaks
    expect(hype!.score).toBeGreaterThan(plain!.score)
  })

  it('merges hot buckets separated by a one-bucket dip', () => {
    const chat = syntheticChat({
      durationSeconds: 1200,
      baselinePerSecond: 1,
      bursts: [
        { at: 600, seconds: 10, perSecond: 8 },
        { at: 615, seconds: 10, perSecond: 8 },
      ],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 1200 })

    const peaks = detectPeaks(buckets, { bucketSeconds })

    expect(peaks).toHaveLength(1)
    expect(peaks[0]?.start).toBe(600)
    expect(peaks[0]?.end).toBe(625)
  })

  it('returns peaks in chronological order', () => {
    const chat = syntheticChat({
      durationSeconds: 3000,
      baselinePerSecond: 1,
      bursts: [
        { at: 2400, seconds: 10, perSecond: 8 },
        { at: 400, seconds: 10, perSecond: 8 },
        { at: 1500, seconds: 10, perSecond: 8 },
      ],
    })
    const buckets = bucketize(chat, { bucketSeconds, durationSeconds: 3000 })

    const starts = detectPeaks(buckets, { bucketSeconds }).map((p) => p.start)

    expect(starts).toEqual([400, 1500, 2400])
  })
})
