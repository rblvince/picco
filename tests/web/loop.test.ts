import { describe, expect, it } from 'vitest'
import { LOOP_BREATH_SECONDS } from '../../src/core/edl/loop.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { closeLoop, openLoop } from '../../web/src/lib/editor/loop.ts'
import { makeProject } from '../edl/fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const LOOPED = makeProject(undefined, { segments: [seg('s1', 110, 130)] })
const ONE = { ...LOOPED, finish: { ...LOOPED.finish, loop: false } }
const word = (text: string, start: number, end: number) => ({ text, start, end, kind: 'word' as const })
const SPEECH = { map: { words: [word('vinto!', 125, 126)], pauses: [], sentenceStarts: [] }, reactionAt: null, peakAt: 125 }

describe('loop in the editor', () => {
  it('tidies the tail from the speech and marks the clip as a loop', () => {
    const looped = closeLoop(ONE, SPEECH)
    expect(looped.segments.at(-1)?.source.end).toBeCloseTo(126 + LOOP_BREATH_SECONDS)
    expect(looped.finish.loop).toBe(true)
  })

  it('still loops when the speech is not available, leaving the cut as it is', () => {
    const looped = closeLoop(ONE, null)
    expect(looped.segments).toEqual(ONE.segments)
    expect(looped.finish.loop).toBe(true)
  })

  it('takes the loop off without touching the cut', () => {
    const open = openLoop(closeLoop(ONE, SPEECH))
    expect(open.finish.loop).toBe(false)
    expect(open.segments.at(-1)?.source.end).toBeCloseTo(126 + LOOP_BREATH_SECONDS)
    expect(openLoop(ONE)).toBe(ONE)
    expect(openLoop(LOOPED).finish.loop).toBe(false)
  })
})
