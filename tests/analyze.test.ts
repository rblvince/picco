import { describe, expect, it } from 'vitest'
import { analyzeChat } from '../src/core/analyze.ts'
import { syntheticChat } from './fixtures.ts'

describe('analyzeChat', () => {
  it('turns a chat log into buckets, peaks and ranked clips', () => {
    const messages = syntheticChat({
      durationSeconds: 3600,
      baselinePerSecond: 1,
      bursts: [
        { at: 900, seconds: 15, perSecond: 6 },
        { at: 2400, seconds: 20, perSecond: 10, text: 'OMEGALUL clip it' },
      ],
    })

    const result = analyzeChat({ messages, durationSeconds: 3600, streamer: 'someone' })

    expect(result.buckets.length).toBe(720)
    expect(result.peaks).toHaveLength(2)
    expect(result.clips).toHaveLength(2)
    expect(result.clips[0]!.peakAt).toBeGreaterThan(2400)
    expect(result.clips[0]!.peakAt).toBeLessThan(2420)
  })
})
