import { describe, expect, it } from 'vitest'
import { transcriptLines } from '../../src/core/edl/transcript.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import type { SpeechWord } from '../../src/core/speech.ts'
import { cutSelection, extendSelection, moveSentence, nudgeSentence, selectedIndexes, trimAtPlayhead } from '../../web/src/lib/editor/transcript.ts'
import { makeProject } from '../edl/fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const w = (text: string, start: number, end: number): SpeechWord => ({ text, start, end, kind: 'word' })
const WORDS = [w('ciao', 110.5, 111), w('a', 111.1, 111.3), w('tutti.', 111.4, 112), w('oggi', 113, 113.5), w('gioco.', 113.6, 114.2), w('vai!', 121, 121.6)]
const MAP = { words: WORDS, sentenceStarts: [110.5, 113, 121] }
const CUT = makeProject(undefined, { segments: [seg('a', 110, 116), seg('b', 120, 130)] })
const OPENED = makeProject(undefined, { segments: [seg('o', 121, 122), seg('a', 110, 116), seg('b', 120, 130)] })

describe('word selection', () => {
  it('starts on a click and stretches with shift, either way', () => {
    const one = extendSelection(null, 2, false)
    expect(one).toEqual({ anchor: 2, focus: 2 })
    expect(selectedIndexes(extendSelection(one, 0, true))).toEqual([0, 1, 2])
    expect(selectedIndexes(extendSelection(one, 4, false))).toEqual([4])
  })
})

describe('cutSelection', () => {
  it('ripple-deletes from the first selected word to the last', () => {
    const cut = cutSelection(CUT, WORDS, { anchor: 1, focus: 2 })
    expect(cut.segments.map((s) => s.source)).toEqual([
      { start: 110, end: 111.1 },
      { start: 112, end: 116 },
      { start: 120, end: 130 },
    ])
  })

  it('refuses an empty selection in Italian', () => {
    expect(() => cutSelection(CUT, WORDS, null)).toThrow(/parole/)
  })

  it('cuts only inside one piece, and says when the words are already gone', () => {
    expect(() => cutSelection(CUT, WORDS, { anchor: 4, focus: 5 })).toThrow(/un solo pezzo/)
    const gone = [w('ehm', 117, 117.4)]
    expect(() => cutSelection(CUT, gone, { anchor: 0, focus: 0 })).toThrow(/già tagliat/)
  })

  it('says so instead of doing nothing when the cut is too short or leaves too little clip', () => {
    expect(() => cutSelection(CUT, [w('sì', 111, 111.1)], { anchor: 0, focus: 0 })).toThrow(/troppo/)
    const short = makeProject(undefined, { segments: [seg('a', 110, 116)] })
    expect(() => cutSelection(short, [w('lungo', 110.5, 113)], { anchor: 0, focus: 0 })).toThrow(/troppo/)
  })
})

describe('moving sentences', () => {
  const lines = transcriptLines(CUT, MAP)

  it('drops a sentence before a segment', () => {
    const moved = moveSentence(CUT, { start: 113, end: 116 }, 0)
    expect(moved.segments[0]?.source).toEqual({ start: 113, end: 116 })
  })

  it('nudges a sentence one place up or down', () => {
    const first = lines[0]
    if (!first) throw new Error('no line')
    expect(nudgeSentence(CUT, first, 1, -1).segments.map((s) => s.source.start)).toEqual([113, 110, 120])
    expect(nudgeSentence(CUT, first, 0, 1).segments.map((s) => s.source.start)).toEqual([113, 110, 120])
    expect(nudgeSentence(CUT, first, 1, 1).segments.map((s) => s.source.start)).toEqual([110, 120, 113])
  })

  it('says in Italian why a sentence cannot go up, or out of the cold open', () => {
    const first = lines[0]
    if (!first) throw new Error('no line')
    expect(() => nudgeSentence(CUT, first, 0, -1)).toThrow(/già in testa/)
    expect(() => moveSentence(OPENED, { start: 110, end: 113 }, 0)).toThrow(/picco/)
  })

  it('nudges a sentence in the middle of a shot past its neighbour only', () => {
    const long = makeProject(undefined, { segments: [seg('a', 110, 122)] })
    const map = { words: [w('uno.', 110.5, 111), w('due.', 113.5, 114), w('tre.', 116.5, 117), w('quattro.', 119.5, 120)], sentenceStarts: [110.5, 113.5, 116.5, 119.5] }
    const [line] = transcriptLines(long, map)
    if (!line) throw new Error('no line')
    const order = (p: typeof long): string[] => transcriptLines(p, map).flatMap((l) => l.sentences.map((s) => s.words.map((x) => x.text).join(' ')))
    expect(order(nudgeSentence(long, line, 2, -1))).toEqual(['uno.', 'tre.', 'due.', 'quattro.'])
    expect(order(nudgeSentence(long, line, 1, 1))).toEqual(['uno.', 'tre.', 'due.', 'quattro.'])
  })

  it('moves the body copy of what the cold open repeats, from the line it was dragged from', () => {
    const moved = moveSentence(OPENED, { start: 121, end: 122 }, 1, 2)
    expect(moved.segments.map((s) => s.source.start)).toEqual([121, 121, 110, 120, 122])
  })

  it('names the real reason when a sentence is too short to stand alone', () => {
    expect(() => moveSentence(CUT, { start: 113, end: 113.05 }, 0)).toThrow(/breve/)
  })
})

describe('trimAtPlayhead', () => {
  const edges = [111, 113.5, 121]

  it('trims the playing segment edge to the playhead, caught by a nearby word edge', () => {
    expect(trimAtPlayhead(CUT, { vod: 113.45, segment: 0 }, 'end', edges).segments[0]?.source).toEqual({ start: 110, end: 113.5 })
    expect(trimAtPlayhead(CUT, { vod: 125, segment: null }, 'start', edges).segments[1]?.source).toEqual({ start: 125, end: 130 })
  })

  it('leaves the edit alone outside any segment', () => {
    expect(trimAtPlayhead(CUT, { vod: 118, segment: null }, 'end', edges)).toBe(CUT)
  })
})
