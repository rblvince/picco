import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEECH_OPTIONS, parseLevels, quietSpans, reactionAt, speechMap, type Level } from '../src/core/speech.ts'
import type { Word } from '../src/core/subtitles.ts'

const STEP = 0.05
const w = (text: string, start: number, end: number): Word => ({ text, start, end })
/** A level series from a strip: '_' quiet (-60 dB), '.' talk (-30 dB), 'O' shout (-12 dB), one char per 50 ms. */
const strip = (pattern: string): Level[] =>
  [...pattern].map((c, i) => ({ t: Math.round(i * STEP * 1000) / 1000, db: c === '_' ? -60 : c === 'O' ? -12 : -30 }))

describe('parseLevels', () => {
  it('reads the ametadata print of astats into time and level pairs', () => {
    const text = [
      'frame:0    pts:117     pts_time:0.0073125',
      'lavfi.astats.Overall.RMS_level=-97.725953',
      'frame:1    pts:917     pts_time:0.0573125',
      'lavfi.astats.Overall.RMS_level=-inf',
      'frame:2    pts:1717    pts_time:0.107313',
      'lavfi.astats.Overall.RMS_level=-22.5',
    ].join('\n')
    expect(parseLevels(text)).toEqual([
      { t: 0.007, db: -97.726 },
      { t: 0.057, db: -120 },
      { t: 0.107, db: -22.5 },
    ])
  })

  it('returns nothing for output with no levels', () => {
    expect(parseLevels('garbage\n')).toEqual([])
  })
})

describe('quietSpans', () => {
  it('finds runs well below the clip median that last long enough', () => {
    // 1 s talk, 0.5 s quiet, 1 s talk, 0.1 s quiet (too short), 1 s talk
    const levels = strip(`${'.'.repeat(20)}${'_'.repeat(10)}${'.'.repeat(20)}${'_'.repeat(2)}${'.'.repeat(20)}`)
    expect(quietSpans(levels)).toEqual([{ start: 1, end: 1.5 }])
  })

  it('is relative to the clip: steady game noise under the voice is not silence', () => {
    expect(quietSpans(strip('.'.repeat(60)))).toEqual([])
  })

  it('reports a quiet tail up to the end of the last level', () => {
    expect(quietSpans(strip(`${'.'.repeat(40)}${'_'.repeat(10)}`))).toEqual([{ start: 2, end: 2.5 }])
  })
})

describe('speechMap', () => {
  it('pulls a word whisper stretched over a silence back to where the voice is', () => {
    const map = speechMap([w('Oh', 0, 3.9), w('honey', 3.9, 4.3)], [{ start: 0, end: 2.2 }])
    expect(map.words[0]).toMatchObject({ text: 'Oh', start: 2.2, end: 3.9, kind: 'word' })
  })

  it('keeps the longer voiced side when a silence sits inside a word', () => {
    expect(speechMap([w('allora', 1, 4)], [{ start: 1.5, end: 3 }]).words[0]).toMatchObject({ start: 3, end: 4 })
    expect(speechMap([w('muoverla', 32.24, 32.91)], [{ start: 32.5, end: 32.76 }]).words[0]).toMatchObject({ start: 32.24, end: 32.5 })
  })

  it('gives a word squeezed to a sliver by a silence at least 0.1 s, ending where whisper ended it', () => {
    expect(speechMap([w('Oh', 0.03, 3.94)], [{ start: 0, end: 3.907 }]).words[0]).toMatchObject({ start: 3.84, end: 3.94 })
  })

  it('marks Italian and English fillers, punctuation and case aside', () => {
    const map = speechMap([w('Ehm,', 0, 0.4), w('cioè', 0.4, 0.7), w('vai', 0.7, 1), w('uhm...', 1, 1.3)], [])
    expect(map.words.map((x) => x.kind)).toEqual(['filler', 'filler', 'word', 'filler'])
  })

  it('takes the filler list from the options', () => {
    const map = speechMap([w('tipo', 0, 0.3), w('cioè', 0.3, 0.6)], [], { ...DEFAULT_SPEECH_OPTIONS, fillers: ['tipo'] })
    expect(map.words.map((x) => x.kind)).toEqual(['filler', 'word'])
  })

  it('marks a quick restart of the same word as a repeat, keeping the second one', () => {
    const map = speechMap([w('il', 0, 0.2), w('Il', 0.3, 0.5), w('gioco', 0.5, 1), w('what', 1.2, 1.5), w('what', 3, 3.3)], [])
    expect(map.words.map((x) => x.kind)).toEqual(['repeat', 'word', 'word', 'word', 'word'])
  })

  it('leaves a word said three times or more alone: that is emphasis, not a stumble', () => {
    const map = speechMap([w('wait', 0, 0.4), w('Wait', 0.4, 0.8), w('wait!', 0.8, 1.2), w('Hela', 1.3, 1.6)], [])
    expect(map.words.map((x) => x.kind)).toEqual(['word', 'word', 'word', 'word'])
  })

  it('lists the pauses long enough to cut', () => {
    const map = speechMap([w('a', 0, 1), w('b', 2, 3)], [
      { start: 1, end: 1.2 },
      { start: 1.2, end: 1.25 },
      { start: 4, end: 5 },
    ])
    expect(map.pauses).toEqual([{ start: 4, end: 5 }])
  })

  it('starts a sentence after punctuation or after a long pause', () => {
    const words = [w('Ciao.', 0, 0.5), w('Come', 0.6, 0.9), w('va', 0.9, 1.2), w('bene', 2.5, 3)]
    expect(speechMap(words, [{ start: 1.2, end: 2.5 }]).sentenceStarts).toEqual([0, 0.6, 2.5])
  })

  it('never loses a word: one a silence swallows whole keeps its whisper timing', () => {
    expect(speechMap([w('Thank', 1, 1.2), w('you', 2, 2.5)], [{ start: 0.9, end: 1.4 }]).words[0]).toMatchObject({ text: 'Thank', start: 1, end: 1.2 })
  })
})

describe('reactionAt', () => {
  it('finds the loudest stretch shortly before the chat peak', () => {
    // talk for 10 s with a shout at 6.0–6.5 s; the chat peaks at 8 s
    const levels = strip(`${'.'.repeat(120)}${'O'.repeat(10)}${'.'.repeat(80)}`)
    expect(reactionAt(levels, 8)).toBe(6)
  })

  it('ignores a louder moment far from the peak', () => {
    const levels = strip(`${'O'.repeat(10)}${'.'.repeat(250)}${'O'.repeat(4)}${'.'.repeat(100)}`)
    expect(reactionAt(levels, 14)).toBe(13)
  })

  it('returns null without levels near the peak', () => {
    expect(reactionAt([], 5)).toBeNull()
  })
})
