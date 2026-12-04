import { describe, expect, it } from 'vitest'
import { reactionFocusOf, withEmphasis } from '../../src/core/edl/rhythm.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { emphasisAt, focusOnPeak } from '../../web/src/lib/editor/rhythm.ts'
import { makeProject } from '../edl/fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const BODY = makeProject(undefined, { segments: [seg('s1', 120, 135), seg('s2', 136, 150)] })

describe('focusOnPeak', () => {
  it('hands the whole frame to the cam around the chat peak', () => {
    expect(reactionFocusOf(focusOnPeak(BODY, null, 144))).toEqual({ start: 143.7, end: 145.2 })
  })

  it('refuses, in Italian, a peak the edit cuts out', () => {
    expect(() => focusOnPeak(BODY, null, 135.5)).toThrow(/picco/)
  })
})

describe('emphasisAt', () => {
  it('toggles the emphasis at the playhead', () => {
    const once = emphasisAt(BODY, 140)
    expect(once.emphases).toEqual([140])
    expect(emphasisAt(once, 140).emphases).toEqual([])
  })

  it('refuses, in Italian, a moment the edit cuts out', () => {
    expect(() => emphasisAt(BODY, 135.5)).toThrow(/tagliato/)
    expect(withEmphasis(BODY, 121).emphases).toEqual([121])
  })
})
