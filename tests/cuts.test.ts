import { describe, expect, it } from 'vitest'
import { addCut, keptSpans, spansDuration, toOutputTime } from '../src/core/cuts.ts'
import { heatInSpans } from '../src/core/signature.ts'
import { wordsInSpans } from '../src/core/subtitles.ts'

describe('keptSpans', () => {
  it('keeps the whole range without cuts', () => {
    expect(keptSpans(10, 40, [])).toEqual([{ start: 10, end: 40 }])
  })

  it('removes the cut parts, sorting, merging and clamping them to the range', () => {
    const cuts = [{ start: 30, end: 35 }, { start: 5, end: 12 }, { start: 32, end: 36 }]
    expect(keptSpans(10, 40, cuts)).toEqual([{ start: 12, end: 30 }, { start: 36, end: 40 }])
  })

  it('ignores cuts outside the range and drops slivers too short to render', () => {
    expect(keptSpans(10, 40, [{ start: 50, end: 60 }, { start: 10.02, end: 20 }])).toEqual([{ start: 20, end: 40 }])
  })

  it('measures the kept length', () => {
    expect(spansDuration([{ start: 12, end: 30 }, { start: 36, end: 40 }])).toBe(22)
  })
})

describe('addCut', () => {
  it('adds a cut inside the range, merging it with the ones it touches', () => {
    const cuts = [{ start: 12, end: 15 }]
    expect(addCut(cuts, { start: 18, end: 14 }, 10, 40)).toEqual([{ start: 12, end: 18 }])
    expect(cuts).toEqual([{ start: 12, end: 15 }])
  })

  it('ignores a cut outside the range or too short to matter', () => {
    expect(addCut([], { start: 41, end: 45 }, 10, 40)).toEqual([])
    expect(addCut([], { start: 20, end: 20.05 }, 10, 40)).toEqual([])
  })

  it('keeps cuts left outside a narrowed range, so widening it back restores them', () => {
    const cuts = [{ start: 40, end: 45 }]
    expect(addCut(cuts, { start: 52, end: 55 }, 50, 60)).toEqual([{ start: 40, end: 45 }, { start: 52, end: 55 }])
    expect(keptSpans(30, 60, addCut(cuts, { start: 52, end: 55 }, 50, 60))).toEqual([
      { start: 30, end: 40 },
      { start: 45, end: 52 },
      { start: 55, end: 60 },
    ])
  })

  it('clips a drawn cut to the range edges and handles a cut covering everything', () => {
    expect(addCut([], { start: 5, end: 15 }, 10, 40)).toEqual([{ start: 10, end: 15 }])
    expect(keptSpans(10, 40, [{ start: 0, end: 50 }])).toEqual([])
  })
})

describe('toOutputTime', () => {
  const spans = [{ start: 12, end: 30 }, { start: 36, end: 40 }]

  it('maps a moment to its place in the edited clip', () => {
    expect(toOutputTime(15, spans)).toBe(3)
    expect(toOutputTime(37, spans)).toBe(19)
  })

  it('is null for a moment that was cut or lies outside', () => {
    expect(toOutputTime(33, spans)).toBeNull()
    expect(toOutputTime(41, spans)).toBeNull()
  })
})

describe('wordsInSpans', () => {
  const words = [
    { text: 'ciao', start: 1, end: 1.5 },
    { text: 'noia', start: 3, end: 3.5 },
    { text: 'boom', start: 6, end: 6.4 },
  ]

  it('drops the words of the cut parts and closes the gap', () => {
    expect(wordsInSpans(words, [{ start: 0, end: 2 }, { start: 5, end: 8 }])).toEqual([
      { text: 'ciao', start: 1, end: 1.5 },
      { text: 'boom', start: 3, end: 3.4 },
    ])
  })
})

describe('heatInSpans', () => {
  const buckets = [
    { start: 0, messages: 10 },
    { start: 10, messages: 40 },
    { start: 20, messages: 80 },
  ]

  it('stitches the chat heat of the kept parts on the edited timeline', () => {
    expect(heatInSpans(buckets, 10, [{ start: 5, end: 8 }, { start: 22, end: 30 }])).toEqual([
      { at: 0, level: 0.125, rate: 1 },
      { at: 3, level: 1, rate: 8 },
    ])
  })
})
