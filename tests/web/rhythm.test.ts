import { describe, expect, it } from 'vitest'
import { reactionFocusOf, withEmphasis } from '../../src/core/edl/rhythm.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { emphasisAt, emphasisSummary, focusOnPeak } from '../../web/src/lib/editor/rhythm.ts'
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

describe('emphasisSummary', () => {
  it('reads each emphasis in output time, like the player: after a cold open the clip proper starts later', () => {
    const plain = makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 120, 130)], emphases: [110, 125] })
    expect(emphasisSummary(plain)).toBe('0:00.0 · 0:10.0')
    const opened = makeProject(undefined, { segments: [seg('o', 124, 126), seg('a', 110, 115), seg('b', 120, 130)], emphases: [110] })
    expect(emphasisSummary(opened)).toBe('0:02.0')
  })

  it('says when there is none', () => {
    expect(emphasisSummary(makeProject())).toBe('Nessuna enfasi')
  })
})
