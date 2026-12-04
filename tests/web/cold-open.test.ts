import { describe, expect, it } from 'vitest'
import { coldOpenOf } from '../../src/core/edl/cold-open.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { openOnPeak } from '../../web/src/lib/editor/cold-open.ts'
import { makeProject } from '../edl/fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const BODY = makeProject(undefined, { segments: [seg('s1', 120, 135), seg('s2', 136, 150)] })
const SPEECH = {
  map: { words: [{ text: 'NO', start: 140, end: 141, kind: 'word' as const }], pauses: [], sentenceStarts: [] },
  reactionAt: 140,
  peakAt: 142,
}

describe('openOnPeak', () => {
  it('opens on the reaction heard in the clip', () => {
    expect(coldOpenOf(openOnPeak(BODY, SPEECH, 142))).toEqual({ start: 139.7, end: 141.3 })
  })

  it('opens on the chat peak when the speech is not available', () => {
    expect(coldOpenOf(openOnPeak(BODY, null, 144))).toEqual({ start: 143.7, end: 145.2 })
  })

  it('refuses, in Italian, a peak the edit cuts out', () => {
    expect(() => openOnPeak(BODY, null, 135.5)).toThrow(/picco/)
  })
})
