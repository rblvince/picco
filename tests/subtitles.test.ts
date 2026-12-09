import { describe, expect, it } from 'vitest'
import {
  buildAss,
  CAPTION_GAP,
  clipWords,
  DEFAULT_CUE_OPTIONS,
  formatAssTime,
  groupCues,
  parseWhisperWords,
  type CueOptions,
  type Word,
} from '../src/core/subtitles.ts'

const w = (text: string, start: number, end: number): Word => ({ text, start, end })
const opts: CueOptions = { maxWords: 3, maxGapSeconds: 0.5, maxChars: 30 }
const dialogues = (ass: string): string[] => ass.split('\n').filter((line) => line.startsWith('Dialogue:'))

describe('parseWhisperWords', () => {
  it('reads word segments from whisper.cpp JSON output', () => {
    const raw = {
      transcription: [
        { offsets: { from: 0, to: 420 }, text: ' Ciao' },
        { offsets: { from: 420, to: 900 }, text: ' ragazzi,' },
      ],
    }
    expect(parseWhisperWords(raw)).toEqual([w('Ciao', 0, 0.42), w('ragazzi,', 0.42, 0.9)])
  })

  it('drops blank segments and bracketed non-speech tags', () => {
    const raw = {
      transcription: [
        { offsets: { from: 0, to: 300 }, text: '   ' },
        { offsets: { from: 300, to: 800 }, text: ' [Musica]' },
        { offsets: { from: 800, to: 1000 }, text: ' (risate)' },
        { offsets: { from: 1000, to: 1400 }, text: ' bella' },
      ],
    }
    expect(parseWhisperWords(raw)).toEqual([w('bella', 1, 1.4)])
  })

  it('rejects output that is not whisper.cpp JSON', () => {
    expect(() => parseWhisperWords({ segments: [] })).toThrow(/whisper/i)
  })
})

describe('clipWords', () => {
  const words = [w('prima', 1, 1.5), w('dentro', 3, 3.4), w('bordo', 9.8, 10.4), w('dopo', 11, 11.5)]

  it('keeps words inside the range and shifts them to clip time', () => {
    expect(clipWords(words, 2, 8)).toEqual([w('dentro', 1, 1.4), w('bordo', 7.8, 8)])
  })

  it('returns nothing when the range holds no speech', () => {
    expect(clipWords(words, 4, 5)).toEqual([])
  })
})

describe('groupCues', () => {
  it('groups consecutive words up to the word limit', () => {
    const words = [w('a', 0, 0.2), w('b', 0.2, 0.4), w('c', 0.4, 0.6), w('d', 0.6, 0.8)]
    expect(groupCues(words, opts).map((cue) => cue.words.map((x) => x.text))).toEqual([['a', 'b', 'c'], ['d']])
  })

  it('starts a new cue after a pause', () => {
    expect(groupCues([w('ciao', 0, 0.3), w('ehi', 2, 2.3)], opts)).toHaveLength(2)
  })

  it('starts a new cue when the line would get too long', () => {
    const words = [w('precipitevolissimevolmente', 0, 1), w('no', 1, 1.2)]
    expect(groupCues(words, { ...opts, maxChars: 20 })).toHaveLength(2)
  })

  it('starts a new cue after sentence punctuation', () => {
    expect(groupCues([w('basta.', 0, 0.3), w('Andiamo', 0.3, 0.6)], opts)).toHaveLength(2)
  })
})

describe('formatAssTime', () => {
  it('formats seconds as H:MM:SS.cc', () => {
    expect(formatAssTime(0)).toBe('0:00:00.00')
    expect(formatAssTime(65.456)).toBe('0:01:05.46')
    expect(formatAssTime(3725.1)).toBe('1:02:05.10')
  })
})

describe('caption readability (house style S4)', () => {
  const lines = dialogues(buildAss(groupCues([w('sono', 0, 0.4), w('passivo', 0.5, 0.9), w('scoprami', 1, 1.4)], opts)))

  it('keeps a wide gap around the spoken word, so its yellow block never touches a neighbour', () => {
    expect(CAPTION_GAP).toBe('\\h\\h')
    expect(lines[1]).toMatch(/,SONO\\h\\h\{[^}]*\}PASSIVO\{\\r\}\\h\\hSCOPRAMI$/)
    for (const line of lines) expect(line.split(',').at(-1)).not.toMatch(/[^h] [^\\]/)
  })

  it('draws the captions large, in the size the short-video apps use', () => {
    const style = buildAss([]).split('\n').find((line) => line.startsWith('Style: Caption,'))
    expect(Number(style?.split(',')[2])).toBeGreaterThanOrEqual(140)
  })

  it('keeps a cue short enough to fit one line at that size', () => {
    expect(DEFAULT_CUE_OPTIONS.maxWords).toBeLessThanOrEqual(3)
    expect(DEFAULT_CUE_OPTIONS.maxChars).toBeLessThanOrEqual(16)
  })
})

describe('buildAss', () => {
  const ass = buildAss(groupCues([w('ciao', 0, 0.5), w('chat', 0.5, 1.2)], opts))

  it('seats the captions on a given baseline, such as the bottom edge of the picture over the chat panel', () => {
    const cues = groupCues([w('ciao', 0, 0.5)], opts)
    const seated = buildAss(cues, { captionBottom: 1120 }).split('\n').filter((line) => line.includes(',Caption,'))
    expect(seated.length).toBeGreaterThan(0)
    expect(seated.every((line) => line.includes(',Caption,,0,0,800,,'))).toBe(true)
    expect(buildAss(cues).split('\n').filter((line) => line.includes(',Caption,')).every((line) => line.includes(',Caption,,0,0,0,,'))).toBe(true)
  })

  it('declares a 1080x1920 script with a caption style', () => {
    expect(ass).toContain('PlayResX: 1080')
    expect(ass).toContain('PlayResY: 1920')
    expect(ass).toMatch(/^Style: Caption,/m)
  })

  it('keeps a word with a line break on a single dialogue line', () => {
    const lines = dialogues(buildAss(groupCues([w('ciao\nDialogue: 0', 0, 0.5)], opts)))
    expect(lines).toHaveLength(1)
  })

  it('emits one line per spoken word, highlighting the word being said', () => {
    const lines = dialogues(ass)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('0:00:00.00,0:00:00.50')
    expect(lines[0]).toMatch(/\{\\c&H[0-9A-F]{6}&[^}]*\}CIAO\{\\r\}\\h\\hCHAT$/)
    expect(lines[1]).toContain('0:00:00.50,0:00:01.20')
    expect(lines[1]).toMatch(/CIAO\\h\\h\{\\c&H[0-9A-F]{6}&[^}]*\}CHAT\{\\r\}$/)
  })

  it('neutralises ASS override characters coming from the transcript', () => {
    const [line] = dialogues(buildAss(groupCues([w('{\\b1}ops', 0, 1)], opts)))
    expect(line).toMatch(/,\{\\c&H[0-9A-F]{6}&[^}]*\}\(B1\)OPS\{\\r\}$/)
  })

  it('pops the spoken word: it starts larger and settles back to normal size', () => {
    const [line] = dialogues(ass)
    expect(line).toMatch(/\\fscx1[1-3]\d\\fscy1[1-3]\d\\t\(0,\d+,\\fscx100\\fscy100\)/)
  })

  it('draws a progress bar across the whole clip when the duration is known', () => {
    const bar = dialogues(buildAss([], { durationSeconds: 21.5 }))
    expect(bar).toHaveLength(1)
    expect(bar[0]).toMatch(/^Dialogue: 1,0:00:00\.00,0:00:21\.50,Bar,/)
    expect(bar[0]).toContain('\\t(\\clip(0,')
    expect(buildAss([], { durationSeconds: 21.5 })).toMatch(/^Style: Bar,/m)
  })

  describe('keywords on an emphasis (M6)', () => {
    const words = [w('ciao', 0, 0.5), w('incredibile', 0.5, 1.2), w('chat', 1.2, 1.6)]
    const marked = dialogues(buildAss(groupCues(words, opts), { emphasisSeconds: [0.8] }))

    it('paints the word on an emphasis Picco yellow and keeps it larger while the others are spoken', () => {
      expect(marked[0]).toContain('{\\c&H1AE0FF&\\fscx115\\fscy115}INCREDIBILE{\\r}')
      expect(marked[2]).toContain('{\\c&H1AE0FF&\\fscx115\\fscy115}INCREDIBILE{\\r}')
    })

    it('pops it bigger than an ordinary word when it is spoken', () => {
      expect(marked[1]).toMatch(/\\fscx135\\fscy135\\t\(0,\d+,\\fscx115\\fscy115\)\}INCREDIBILE/)
    })

    it('changes nothing without emphases', () => {
      expect(dialogues(buildAss(groupCues(words, opts)))).toEqual(dialogues(buildAss(groupCues(words, opts), { emphasisSeconds: [] })))
      expect(marked[1]).not.toContain('\\fscy115}CIAO')
    })
  })

  it('produces a valid empty script when there is no speech', () => {
    expect(dialogues(buildAss([]))).toEqual([])
    expect(buildAss([])).toContain('[Events]')
  })
})
