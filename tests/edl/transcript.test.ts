import { describe, expect, it } from 'vitest'
import type { SpeechWord } from '../../src/core/speech.ts'
import { moveSpan, rippleTrim, swapSpans, snapToWord, transcriptLines, wordEdges } from '../../src/core/edl/transcript.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const w = (text: string, start: number, end: number): SpeechWord => ({ text, start, end, kind: 'word' })
// Two sentences in the first shot, one in the second; «ehm» falls in the cut between them.
const WORDS = [w('ciao', 110.5, 111), w('a', 111.1, 111.3), w('tutti.', 111.4, 112), w('oggi', 113, 113.5), w('gioco.', 113.6, 114.2), w('ehm', 117, 117.4), w('vai!', 121, 121.6)]
const MAP = { words: WORDS, sentenceStarts: [110.5, 113, 121] }
const CUT = makeProject(undefined, { segments: [seg('a', 110, 116), seg('b', 120, 130)] })

describe('transcriptLines', () => {
  it('lays the words out per segment in play order, split in sentences that cover the whole segment', () => {
    const lines = transcriptLines(CUT, MAP)
    expect(lines.map((line) => line.id)).toEqual(['a', 'b'])
    const [first] = lines
    expect(first?.sentences.map((s) => s.words.map((word) => word.text).join(' '))).toEqual(['ciao a tutti.', 'oggi gioco.'])
    expect(first?.sentences.map((s) => s.span)).toEqual([
      { start: 110, end: 113 },
      { start: 113, end: 116 },
    ])
    expect(first?.sentences[1]?.words[0]?.index).toBe(3)
  })

  it('leaves out the words the edit cuts, and repeats the ones a cold open shows twice', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 121, 122), seg('a', 110, 116), seg('b', 120, 130)] })
    const lines = transcriptLines(opened, MAP)
    expect(lines.flatMap((line) => line.sentences.flatMap((s) => s.words.map((word) => word.text)))).toEqual([
      'vai!', 'ciao', 'a', 'tutti.', 'oggi', 'gioco.', 'vai!',
    ])
    expect(lines[0]?.segment).toBe(0)
  })
})

describe('moveSpan', () => {
  it('lifts a sentence out of its shot and plays it where it is dropped', () => {
    const moved = moveSpan(CUT, { start: 113, end: 116 }, 0)
    expect(moved.segments.map((s) => s.source)).toEqual([
      { start: 113, end: 116 },
      { start: 110, end: 113 },
      { start: 120, end: 130 },
    ])
    expect(new Set(moved.segments.map((s) => s.id)).size).toBe(3)
  })

  it('moves a sentence to the end, splitting the shot around it', () => {
    const moved = moveSpan(CUT, { start: 111, end: 112 }, 2)
    expect(moved.segments.map((s) => s.source)).toEqual([
      { start: 110, end: 111 },
      { start: 112, end: 116 },
      { start: 120, end: 130 },
      { start: 111, end: 112 },
    ])
  })

  it('is the same edit when the sentence lands where it already plays', () => {
    expect(moveSpan(CUT, { start: 120, end: 130 }, 1)).toBe(CUT)
    expect(moveSpan(CUT, { start: 120, end: 130 }, 2)).toBe(CUT)
  })

  it('keeps the cold open first and refuses a span no single segment shows', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 121, 122), seg('a', 110, 116), seg('b', 120, 130)] })
    expect(() => moveSpan(opened, { start: 110, end: 113 }, 0)).toThrow(/cold open/i)
    expect(() => moveSpan(opened, { start: 121, end: 122 }, 3, 0)).toThrow(/cold open/i)
    expect(() => moveSpan(CUT, { start: 115, end: 121 }, 0)).toThrow(/one segment/i)
  })

  it('moves a body sentence the cold open repeats, when told which segment it comes from', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 121, 122), seg('a', 110, 116), seg('b', 120, 130)] })
    const moved = moveSpan(opened, { start: 121, end: 122 }, 1, 2)
    expect(moved.segments.map((s) => s.source)).toEqual([
      { start: 121, end: 122 },
      { start: 121, end: 122 },
      { start: 110, end: 116 },
      { start: 120, end: 121 },
      { start: 122, end: 130 },
    ])
  })

  it('is the same edit when a partial sentence lands next to itself', () => {
    const one = makeProject(undefined, { segments: [seg('a', 110, 120)] })
    expect(moveSpan(one, { start: 115, end: 120 }, 1)).toBe(one)
    expect(moveSpan(one, { start: 110, end: 112 }, 0)).toBe(one)
  })

  it('refuses a target outside the clip instead of dropping the sentence', () => {
    expect(() => moveSpan(CUT, { start: 113, end: 116 }, -1)).toThrow(/place/i)
    expect(() => moveSpan(CUT, { start: 113, end: 116 }, 1.5)).toThrow(/place/i)
    expect(() => moveSpan(CUT, { start: 113, end: 116 }, 3)).toThrow(/place/i)
  })
})

describe('swapSpans', () => {
  it('plays two neighbouring sentences of one segment the other way round', () => {
    const one = makeProject(undefined, { segments: [seg('a', 110, 120)] })
    const swapped = swapSpans(one, 0, { start: 112, end: 115 }, { start: 115, end: 118 })
    expect(swapped.segments.map((s) => s.source)).toEqual([
      { start: 110, end: 112 },
      { start: 115, end: 118 },
      { start: 112, end: 115 },
      { start: 118, end: 120 },
    ])
    expect(swapped.segments[0]?.id).toBe('a')
    expect(new Set(swapped.segments.map((s) => s.id)).size).toBe(4)
  })

  it('refuses spans that are not neighbours inside that segment', () => {
    const one = makeProject(undefined, { segments: [seg('a', 110, 120)] })
    expect(() => swapSpans(one, 0, { start: 112, end: 114 }, { start: 115, end: 118 })).toThrow(/neighbour/i)
    expect(() => swapSpans(one, 0, { start: 115, end: 118 }, { start: 118, end: 125 })).toThrow(/neighbour/i)
  })
})

describe('rippleTrim', () => {
  it('moves one edge of a segment: the rest of the clip closes up behind it', () => {
    expect(rippleTrim(CUT, 0, 'end', 114).segments.map((s) => s.source)).toEqual([
      { start: 110, end: 114 },
      { start: 120, end: 130 },
    ])
    expect(rippleTrim(CUT, 1, 'start', 118).segments[1]?.source).toEqual({ start: 118, end: 130 })
  })

  it('stops at the neighbouring segment and at the source in a chronological edit', () => {
    expect(rippleTrim(CUT, 0, 'end', 125).segments[0]?.source).toEqual({ start: 110, end: 120 })
    expect(rippleTrim(CUT, 0, 'start', 90).segments[0]?.source).toEqual({ start: 100, end: 116 })
  })

  it('leaves the edit alone when the segment would vanish or the clip get too short', () => {
    expect(rippleTrim(CUT, 0, 'start', 116)).toBe(CUT)
    expect(rippleTrim(CUT, 1, 'end', 120.05)).toBe(CUT)
    expect(rippleTrim(CUT, 5, 'end', 112)).toBe(CUT)
    const short = makeProject(undefined, { segments: [seg('a', 110, 116)] })
    expect(rippleTrim(short, 0, 'end', 112)).toBe(short)
  })
})

describe('word snapping', () => {
  it('lists every word edge once, in order', () => {
    expect(wordEdges([w('a', 1, 2), w('b', 2, 3)])).toEqual([1, 2, 3])
  })

  it('catches the nearest word edge within the reach, else keeps the time', () => {
    const edges = wordEdges(WORDS)
    expect(snapToWord(edges, 111.04, 0.1)).toBe(111)
    expect(snapToWord(edges, 112.5, 0.1)).toBe(112.5)
  })
})
