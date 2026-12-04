import { describe, expect, it } from 'vitest'
import { DEFAULT_ROUGH_TUNING, ROUGH_BREATH_SECONDS } from '../../src/core/edl/rough.ts'
import { learnRoughTuning, MIN_VERDICTS, type RoughVerdict } from '../../src/core/edl/rough-taste.ts'

const pause = (seconds: number, accepted: boolean): RoughVerdict => ({ reason: 'pause', seconds, accepted })
const many = (count: number, make: (i: number) => RoughVerdict): RoughVerdict[] => Array.from({ length: count }, (_, i) => make(i))

describe('learnRoughTuning', () => {
  it('keeps the defaults until enough choices are on record', () => {
    expect(learnRoughTuning([])).toEqual(DEFAULT_ROUGH_TUNING)
    const few = many(MIN_VERDICTS - 1, () => pause(0.3, false))
    expect(learnRoughTuning(few)).toEqual({ ...DEFAULT_ROUGH_TUNING, samples: MIN_VERDICTS - 1 })
  })

  it('raises the shortest pause to where the user stops turning pauses off', () => {
    const verdicts = [...many(12, (i) => pause(0.3 + i * 0.02, false)), ...many(12, (i) => pause(0.8 + i * 0.05, true))]
    const { minPause, samples } = learnRoughTuning(verdicts)
    expect(samples).toBe(24)
    expect(minPause).toBeGreaterThan(0.52 + 2 * ROUGH_BREATH_SECONDS)
    expect(minPause).toBeLessThanOrEqual(0.8 + 2 * ROUGH_BREATH_SECONDS)
  })

  it('keeps the default shortest pause when the user takes every pause', () => {
    expect(learnRoughTuning(many(30, (i) => pause(0.2 + i * 0.05, true))).minPause).toBe(DEFAULT_ROUGH_TUNING.minPause)
  })

  it('turns off from the start a kind of cut the user almost always turns off', () => {
    const fillers = many(MIN_VERDICTS, (i) => ({ reason: 'filler' as const, seconds: 0.3, accepted: i === 0 }))
    const pauses = many(MIN_VERDICTS, () => pause(1, true))
    expect(learnRoughTuning([...fillers, ...pauses]).offByDefault).toEqual(['filler'])
  })

  it('never turns off the head or the tail: they shape the clip', () => {
    const tails = many(MIN_VERDICTS, () => ({ reason: 'tail' as const, seconds: 5, accepted: false }))
    expect(learnRoughTuning(tails).offByDefault).toEqual([])
  })
})
