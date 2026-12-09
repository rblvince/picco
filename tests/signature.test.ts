import { describe, expect, it } from 'vitest'
import { formatAssTime } from '../src/core/ass.ts'
import { chatFeed } from '../src/core/chat-scene.ts'
import { heatLevels, hookText, signatureLines } from '../src/core/signature.ts'
import { buildAss, type Cue } from '../src/core/subtitles.ts'

const dialogues = (ass: string): string[] => ass.split('\n').filter((line) => line.startsWith('Dialogue:'))
const cue = (...words: Array<[string, number, number]>): Cue => ({
  words: words.map(([text, start, end]) => ({ text, start, end })),
})

describe('hookText', () => {
  it('takes the first line of the caption without hashtags, links or emoji', () => {
    expect(hookText('Quando la chat esplode 🔥 #twitch\n📺 twitch.tv/x\n#a #b')).toBe('QUANDO LA CHAT ESPLODE')
  })

  it('cuts long hooks at a word boundary', () => {
    const hook = hookText('Non avrei mai pensato che finisse così male davanti a tutti') ?? ''
    expect(hook.length).toBeLessThanOrEqual(32)
    expect(hook).toBe('NON AVREI MAI PENSATO CHE')
  })

  it('never ends a cut hook on a dangling comma or dash', () => {
    expect(hookText('Guarda questo genio assoluto, - incredibile davvero')).toBe('GUARDA QUESTO GENIO ASSOLUTO')
  })

  it('has no hook without a caption or with only hashtags and emoji', () => {
    expect(hookText(null)).toBeNull()
    expect(hookText('🎮 #twitch #clip')).toBeNull()
  })

  it('never lets ASS override tags through', () => {
    expect(hookText('{\\fs200}ciao\\N')).toBe('(FS200)CIAON')
  })
})

describe('heatLevels', () => {
  const buckets = [
    { start: 0, messages: 10 },
    { start: 10, messages: 40 },
    { start: 20, messages: 20 },
    { start: 30, messages: 80 },
  ]

  it('scales the chat activity of the clip against the busiest moment of the run', () => {
    expect(heatLevels(buckets, 10, 5, 20)).toEqual([
      { at: 0, level: 0.125, rate: 1 },
      { at: 5, level: 0.5, rate: 4 },
      { at: 15, level: 0.25, rate: 2 },
    ])
  })

  it('is empty for a run without chat', () => {
    expect(heatLevels([{ start: 0, messages: 0 }], 10, 0, 10)).toEqual([])
  })
})

describe('buildAss with the Picco signature', () => {
  const cues = [cue(['ciao', 1, 1.4], ['raga', 1.4, 2]), cue(['esplode', 4.1, 4.6])]
  const signature = {
    hook: 'QUANDO LA CHAT ESPLODE',
    peakSeconds: 4,
    heat: [{ at: 0, level: 0.2, rate: 3 }, { at: 3, level: 1, rate: 20 }],
    game: { x: 0, y: 653, width: 1080, height: 607 },
    chat: [{ text: 'NOOO', count: 12 }],
    clockStart: 3600,
  }
  const full = (): string[] => dialogues(buildAss(cues, { durationSeconds: 8, signature }))

  it('turns the spoken word dark inside a yellow block', () => {
    const ass = buildAss(cues)
    expect(ass).toContain('\\3c&H1AE0FF&')
    expect(ass).toMatch(/^Style: Caption,Barlow Condensed Black,/m)
  })

  it('draws the station bug, the chat meter, the game ticks and the lower-third hook', () => {
    const lines = full()
    expect(lines.some((line) => line.endsWith('PICCO'))).toBe(true)
    expect(lines.some((line) => line.endsWith('CHAT'))).toBe(true)
    expect(lines.some((line) => line.endsWith('DALLA LIVE'))).toBe(true)
    expect(lines.some((line) => /^Dialogue: 21,0:00:00\.00,0:00:02\.50,DBlack,.*QUANDO LA(\\N| )CHAT ESPLODE$/.test(line))).toBe(true)
    expect(lines.filter((line) => line.startsWith('Dialogue: 9,'))).toHaveLength(3)
  })

  it('tags the peak without a stinger or a flash, slides the chat cards in, and pops the words there bigger', () => {
    const lines = full()
    expect(lines.some((line) => line.includes('MOMENTO PICCO'))).toBe(false)
    expect(lines.some((line) => line.startsWith('Dialogue: 32,'))).toBe(false)
    expect(lines.some((line) => line.includes('0:00:04.00') && line.endsWith('IL PICCO'))).toBe(true)
    expect(lines.some((line) => line.endsWith('×12'))).toBe(true)
    expect(lines.find((line) => line.includes('}ESPLODE'))).toContain('\\fscx135')
    expect(lines.find((line) => line.includes('}CIAO'))).toContain('\\fscx118')
  })

  it('skips the peak for one outside the clip and draws nothing without a duration', () => {
    const outside = dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, peakSeconds: 9 } }))
    expect(outside.some((line) => line.includes('MOMENTO') || line.includes('IL PICCO'))).toBe(false)
    const noDuration = dialogues(buildAss(cues, { signature }))
    expect(noDuration.some((line) => line.includes('fscx135') || line.includes(',DShape,'))).toBe(false)
  })

  it('leaves the plain karaoke unchanged without a signature', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8 }))
    expect(lines.some((line) => /,(DBlack|DBold|DShape),/.test(line))).toBe(false)
  })

  it('never washes the frame grey at the cold open seam', () => {
    const flashes = (sig: object): number => dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, ...sig } })).filter((l) => l.includes(',0:00:01.60,')).length
    expect(flashes({ seamSeconds: 1.6 })).toBe(0)
  })

  it('keeps only the hook and the peak for a minimal signature', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, minimal: true } }))
    expect(lines.some((line) => line.endsWith('CHAT') || /\}LIVE( |$)/.test(line) || line.includes('×12'))).toBe(false)
    expect(lines.some((line) => /QUANDO LA(\\N| )CHAT ESPLODE$/.test(line))).toBe(true)
    expect(lines.some((line) => line.endsWith('IL PICCO'))).toBe(true)
  })

  it('draws the chat panel even in a minimal signature, with the peak stamp over the picture above it', () => {
    const panel = { lines: [{ at: 1, user: 'Mario', text: 'ma dai' }], rate: [{ at: 0, count: 4 }] }
    const lines = signatureLines({ ...signature, minimal: true, game: null, panel, reaction: { text: 'nooo', count: 9 } }, 8)
    expect(lines.some((line) => line.endsWith('CHAT LIVE'))).toBe(true)
    expect(lines.some((line) => line.includes('Mario'))).toBe(true)
    expect(lines.some((line) => line.endsWith('«NOOO» ×9'))).toBe(true)
    const stamp = lines.find((line) => line.endsWith('IL PICCO') && line.includes('\\move(')) ?? ''
    const [, y] = /\\move\(\d+,(\d+),/.exec(stamp) ?? []
    expect(Number(y)).toBeLessThan(1160)
  })

  it('declares the EDL text style and burns the editor layers between karaoke and signature', () => {
    const ass = buildAss(cues, { durationSeconds: 8, signature, layers: ['Dialogue: 1,0:00:00.00,0:00:08.00,Plain,,0,0,0,,{\\an5\\pos(540,960)}CIAO'] })
    expect(ass).toContain('Style: Plain,')
    expect(dialogues(ass)).toContain('Dialogue: 1,0:00:00.00,0:00:08.00,Plain,,0,0,0,,{\\an5\\pos(540,960)}CIAO')
  })

  it('still draws the bug when the hook and the peak are unknown', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8, signature: { hook: null, peakSeconds: null, heat: [] } }))
    expect(lines.some((line) => line.endsWith('DALLA LIVE') || line.includes('IL PICCO') || line.endsWith('CHAT'))).toBe(false)
    expect(lines.some((line) => line.endsWith('PICCO'))).toBe(true)
  })
})

describe('signatureLines with the chat feed', () => {
  const feed = chatFeed([0.5, 1, 4, 6, 9, 12].map((at, k) => ({ at, text: k % 2 ? 'NOOO' : `messaggio ${k}` })))
  const base = { hook: 'CIAO', peakSeconds: 6, heat: [], feed }
  const feedStarts = (lines: readonly string[]): string[] =>
    lines.filter((line) => /^Dialogue: 2[34],/.test(line)).map((line) => line.split(',')[1] as string)

  it('waits for the opening title and steps aside for the peak', () => {
    const starts = feedStarts(signatureLines(base, 15))
    expect(starts.length).toBeGreaterThan(0)
    expect(starts.every((s) => s >= formatAssTime(2.5))).toBe(true)
    expect(starts.some((s) => s > formatAssTime(5.45) && s < formatAssTime(8.8))).toBe(false)
  })

  it('starts on the first frame when there is no title, and stays out of minimal presets', () => {
    expect(feedStarts(signatureLines({ ...base, hook: null }, 15))).toContain(formatAssTime(0.5))
    expect(feedStarts(signatureLines({ ...base, minimal: true }, 15))).toEqual([])
  })
})
