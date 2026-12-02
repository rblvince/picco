import { describe, expect, it } from 'vitest'
import { heatLevels, hookText } from '../src/core/signature.ts'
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
      { at: 0, level: 0.125 },
      { at: 5, level: 0.5 },
      { at: 15, level: 0.25 },
    ])
  })

  it('is empty for a run without chat', () => {
    expect(heatLevels([{ start: 0, messages: 0 }], 10, 0, 10)).toEqual([])
  })
})

describe('buildAss with the Picco signature', () => {
  const cues = [cue(['ciao', 1, 1.4], ['raga', 1.4, 2]), cue(['esplode', 4.1, 4.6])]
  const signature = { hook: 'QUANDO LA CHAT ESPLODE', peakSeconds: 4, heat: [{ at: 0, level: 0.2 }, { at: 3, level: 1 }] }

  it('highlights the spoken word in acid yellow', () => {
    const ass = buildAss(cues)
    expect(ass).toContain('\\c&H1AE0FF&')
    expect(ass).not.toContain('A85CFF')
  })

  it('adds the frame, the PICCO tag and the opening hook', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8, signature }))

    expect(lines.filter((line) => line.includes(',Frame,'))).toHaveLength(4)
    expect(lines.some((line) => line.includes(',Tag,') && line.endsWith('PICCO'))).toBe(true)
    expect(lines.find((line) => line.includes(',Hook,'))).toMatch(/^Dialogue: 3,0:00:00\.00,0:00:02\.50,Hook,.*QUANDO LA CHAT ESPLODE$/)
  })

  it('flashes at the chat peak and gives the words there a bigger pop', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8, signature }))

    expect(lines.find((line) => line.includes(',Flash,'))).toMatch(/^Dialogue: 4,0:00:04\.00,0:00:04\.25,Flash,/)
    expect(lines.find((line) => line.includes('}ESPLODE'))).toContain('\\fscx135')
    expect(lines.find((line) => line.includes('}CIAO'))).toContain('\\fscx118')
  })

  it('fills the chat meter with the heat of each moment, up to the end of the clip', () => {
    const meter = dialogues(buildAss(cues, { durationSeconds: 8, signature })).filter((line) => line.includes(',Meter,'))

    expect(meter).toHaveLength(3)
    expect(meter.at(-1)).toMatch(/^Dialogue: 2,0:00:03\.00,0:00:08\.00,Meter,/)
  })

  it('skips the flash for a peak outside the clip and never pops words without a frame', () => {
    const outside = dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, peakSeconds: 9 } }))
    expect(outside.some((line) => line.includes(',Flash,'))).toBe(false)
    const noDuration = dialogues(buildAss(cues, { signature }))
    expect(noDuration.some((line) => line.includes('fscx135') || line.includes(',Frame,'))).toBe(false)
  })

  it('leaves the plain karaoke unchanged without a signature', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8 }))
    expect(lines.some((line) => /,(Frame|Tag|Hook|Flash|Meter),/.test(line))).toBe(false)
  })

  it('centres the hook on its slot when the editor placed one, in the chosen style', () => {
    const placed = dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, hookSlot: { x: 540, y: 1200, style: 'hook' } } }))
    expect(placed.find((line) => line.includes(',Hook,'))).toContain('{\\an5\\pos(540,1200)\\fad(0,')
    const label = dialogues(buildAss(cues, { durationSeconds: 8, signature: { ...signature, hookSlot: { x: 300, y: 400, style: 'label' } } }))
    const tagLines = label.filter((line) => line.includes(',Tag,'))
    expect(tagLines.find((line) => line.endsWith('QUANDO LA CHAT ESPLODE'))).toMatch(/^Dialogue: 3,0:00:00\.00,0:00:02\.50,Tag,.*\\an5\\pos\(300,400\)/)
  })

  it('declares the EDL text style and burns the editor layers between karaoke and signature', () => {
    const ass = buildAss(cues, { durationSeconds: 8, signature, layers: ['Dialogue: 1,0:00:00.00,0:00:08.00,Plain,,0,0,0,,{\\an5\\pos(540,960)}CIAO'] })
    expect(ass).toContain('Style: Plain,')
    expect(dialogues(ass)).toContain('Dialogue: 1,0:00:00.00,0:00:08.00,Plain,,0,0,0,,{\\an5\\pos(540,960)}CIAO')
  })

  it('skips the hook and the flash when they are unknown', () => {
    const lines = dialogues(buildAss(cues, { durationSeconds: 8, signature: { hook: null, peakSeconds: null, heat: [] } }))
    expect(lines.some((line) => /,(Hook|Flash|Meter),/.test(line))).toBe(false)
    expect(lines.filter((line) => line.includes(',Frame,'))).toHaveLength(4)
  })
})
