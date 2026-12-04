import { describe, expect, it } from 'vitest'
import { LOOP_BREATH_SECONDS, proposeLoopTail, withLoopTail } from '../../src/core/edl/loop.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import type { SpeechWord } from '../../src/core/speech.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const w = (text: string, start: number, end: number): SpeechWord => ({ text, start, end, kind: 'word' })
const ONE = makeProject(undefined, { segments: [seg('a', 110, 130)] })

describe('proposeLoopTail', () => {
  it('ends on the last whole word before the end, a breath after it, so the clip wraps clean', () => {
    const words = [w('dai', 120, 120.5), w('vinto!', 127.4, 128), w('e', 129.4, 130.6)]
    expect(proposeLoopTail(ONE, words)).toBe(128 + LOOP_BREATH_SECONDS)
  })

  it('drops trailing silence after the last word', () => {
    expect(proposeLoopTail(ONE, [w('vinto!', 125, 126)])).toBe(126 + LOOP_BREATH_SECONDS)
  })

  it('skips a word that runs straight into a clipped one', () => {
    const words = [w('vinto', 126, 127), w('il', 128.5, 128.6), w('round', 128.65, 130.5)]
    expect(proposeLoopTail(ONE, words)).toBe(127 + LOOP_BREATH_SECONDS)
  })

  it('is null when the end is already tight, silent, or the clean stop is too far back', () => {
    expect(proposeLoopTail(ONE, [w('vinto!', 129, 129.95)])).toBeNull()
    expect(proposeLoopTail(ONE, [])).toBeNull()
    expect(proposeLoopTail(ONE, [w('uno', 120, 121), w('lunghissimo', 121.1, 131)])).toBeNull()
  })

  it('never leaves the clip under the minimum length', () => {
    const short = makeProject(undefined, { segments: [seg('a', 110, 115.5)] })
    expect(proposeLoopTail(short, [w('ok', 112, 114)])).toBeNull()
  })

  it('trims the last segment, after a cold open too', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 112, 114), seg('a', 110, 120), seg('b', 122, 130)] })
    expect(proposeLoopTail(opened, [w('fine', 126, 127)])).toBe(127 + LOOP_BREATH_SECONDS)
  })
})

describe('withLoopTail', () => {
  const straight = { ...ONE, finish: { ...ONE.finish, loop: false } }

  it('trims the tail and marks the clip as a loop, in one edit', () => {
    const looped = withLoopTail(straight, [w('vinto!', 125, 126)])
    expect(looped.segments[0]?.source).toEqual({ start: 110, end: 126 + LOOP_BREATH_SECONDS })
    expect(looped.finish.loop).toBe(true)
  })

  it('still marks the loop when the tail is already clean', () => {
    const looped = withLoopTail(straight, [w('vinto!', 129, 129.95)])
    expect(looped.segments).toEqual(ONE.segments)
    expect(looped.finish.loop).toBe(true)
  })
})
