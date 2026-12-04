import { describe, expect, it } from 'vitest'
import type { Span } from '../../src/core/cuts.ts'
import { outputDuration } from '../../src/core/edl/evaluate.ts'
import { applyRoughCut, DEFAULT_ROUGH_TUNING, proposeRoughCut, roughDuration, type RoughCut, type RoughTuning } from '../../src/core/edl/rough.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { speechMap } from '../../src/core/speech.ts'
import type { Word } from '../../src/core/subtitles.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const WORD_SECONDS = 0.3
const WORD_GAP = 0.05
const round = (value: number): number => Math.round(value * 1000) / 1000

/** Words of WORD_SECONDS each from `start`, the last one closing the sentence with a full stop. */
function sentence(start: number, count: number): Word[] {
  return Array.from({ length: count }, (_, i) => {
    const at = start + i * (WORD_SECONDS + WORD_GAP)
    return { text: i === count - 1 ? 'parola.' : 'parola', start: round(at), end: round(at + WORD_SECONDS) }
  })
}

/** Five sentences between 102 and 139 s of the 100–160 source; the streamer shouts «NO» at 140. */
const SENTENCES = [102, 112, 120, 128, 136].flatMap((at) => sentence(at, 8))
const SHOUT: Word[] = [
  { text: 'NO', start: 140, end: 140.4 },
  { text: 'NO', start: 140.45, end: 141 },
]
const AFTER = sentence(143, 10)
const WHOLE = makeProject(undefined, { segments: [seg('s1', 100, 160)] })

const proposal = (words: readonly Word[], quiet: readonly Span[] = [], reactionAt: number | null = 140, project = WHOLE, tuning?: RoughTuning) => {
  const sorted = [...words].sort((a, b) => a.start - b.start)
  return proposeRoughCut(project, { map: speechMap(sorted, quiet), reactionAt, peakAt: 142 }, tuning)
}
const find = (cuts: readonly RoughCut[] | undefined, reason: RoughCut['reason']) => cuts?.filter((c) => c.reason === reason).map((c) => c.span) ?? []

describe('proposeRoughCut', () => {
  it('ends half a second after the reaction, cutting what follows', () => {
    expect(find(proposal([...SENTENCES, ...SHOUT, ...AFTER])?.cuts, 'tail')).toEqual([{ start: 141.5, end: 160 }])
  })

  it('opens on the latest sentence start that still leaves 15 s, with a breath before it', () => {
    expect(find(proposal([...SENTENCES, ...SHOUT, ...AFTER])?.cuts, 'head')).toEqual([{ start: 100, end: 119.92 }])
  })

  it('keeps the shout whisper stamps a little after the loudest moment', () => {
    expect(find(proposal([...SENTENCES, ...SHOUT, ...AFTER], [], 139.8)?.cuts, 'tail')).toEqual([{ start: 141.5, end: 160 }])
  })

  it('falls back to the chat peak when no reaction was heard, and ends there if nobody speaks', () => {
    expect(find(proposal([...SENTENCES, ...SHOUT, ...AFTER], [], null)?.cuts, 'tail')).toEqual([{ start: 142.5, end: 160 }])
  })

  it('opens on the earliest sentence of the clip when none leaves 15 s', () => {
    const short = makeProject(undefined, { segments: [seg('s1', 130, 145)] })
    expect(find(proposal([...SENTENCES, ...SHOUT], [], 140, short)?.cuts, 'head')).toEqual([{ start: 130, end: 135.92 }])
  })

  it('cuts pauses between words, keeping a breath on each side', () => {
    const words = [...sentence(120, 8), ...sentence(132, 8), ...SHOUT]
    expect(find(proposal(words, [{ start: 122.8, end: 131.9 }])?.cuts, 'pause')).toEqual([{ start: 122.88, end: 131.82 }])
  })

  it('never cuts into a word inside a pause', () => {
    const words = [...SENTENCES, { text: 'sì', start: 131.6, end: 131.9 }, ...SHOUT]
    expect(find(proposal(words, [{ start: 131, end: 132.1 }])?.cuts, 'pause')).toEqual([{ start: 131.08, end: 131.52 }])
  })

  it('leaves pauses shorter than 0.35 s alone', () => {
    expect(find(proposal([...SENTENCES, ...SHOUT], [{ start: 126, end: 126.3 }])?.cuts, 'pause')).toEqual([])
  })

  it('follows a learned shortest pause, and still proposes the kinds the user turns off (they start off in the editor)', () => {
    const words = [...sentence(120, 8), ...sentence(132, 8), { text: 'ehm', start: 136, end: 136.3 }, ...SHOUT]
    const quiet = [{ start: 122.8, end: 131.9 }]
    const picky = { ...DEFAULT_ROUGH_TUNING, minPause: 10 }
    expect(find(proposal(words, quiet, 140, WHOLE, picky)?.cuts, 'pause')).toEqual([])
    const noFillers = { ...DEFAULT_ROUGH_TUNING, offByDefault: ['filler' as const] }
    expect(find(proposal(words, quiet, 140, WHOLE, noFillers)?.cuts, 'filler')).toHaveLength(1)
    expect(find(proposal(words, quiet, 140, WHOLE, noFillers)?.cuts, 'pause')).toHaveLength(1)
  })

  it('cuts fillers on their word edges', () => {
    const words = [...SENTENCES, { text: 'ehm', start: 133.5, end: 133.9 }, ...SHOUT]
    expect(find(proposal(words)?.cuts, 'filler')).toEqual([{ start: 133.5, end: 133.9 }])
  })

  it('lists cuts in time order and says how long the clip would last with all of them', () => {
    const result = proposal([...SENTENCES, { text: 'ehm', start: 133.5, end: 133.9 }, ...SHOUT, ...AFTER])
    expect(result?.cuts.map((c) => c.reason)).toEqual(['head', 'filler', 'tail'])
    expect(result?.duration).toBeCloseTo(141.5 - 119.92 - 0.4, 3)
  })

  it('does not propose again a pause the edit already cuts', () => {
    const words = [...sentence(120, 8), ...sentence(132, 8), ...SHOUT]
    const edited = makeProject(undefined, { segments: [seg('s1', 100, 122.5), seg('s2', 132, 160)] })
    expect(find(proposal(words, [{ start: 122.8, end: 131.9 }], 140, edited)?.cuts, 'pause')).toEqual([])
  })

  it('has no proposal for a reordered clip', () => {
    const reordered = makeProject(undefined, { segments: [seg('s2', 130, 140), seg('s1', 110, 120)] })
    expect(proposal(SENTENCES, [], 140, reordered)).toBeNull()
  })
})

describe('roughDuration', () => {
  const cut = (reason: RoughCut['reason'], start: number, end: number): RoughCut => ({ reason, span: { start, end } })

  it('says how long the clip lasts with only the chosen cuts, net of the cuts already made', () => {
    const edited = makeProject(undefined, { segments: [seg('s1', 100, 130), seg('s2', 132, 160)] })
    expect(roughDuration(edited, [cut('head', 100, 110), cut('filler', 140, 140.5)])).toBeCloseTo(47.5, 3)
    expect(roughDuration(edited, [])).toBeCloseTo(58, 3)
  })
})

describe('applyRoughCut', () => {
  const cut = (reason: RoughCut['reason'], start: number, end: number): RoughCut => ({ reason, span: { start, end } })

  it('keeps what the chosen cuts leave, in one step', () => {
    const next = applyRoughCut(WHOLE, [cut('head', 100, 119.92), cut('pause', 125, 126), cut('tail', 141.5, 160)])
    expect(next.segments.map((s) => s.source)).toEqual([
      { start: 119.92, end: 125 },
      { start: 126, end: 141.5 },
    ])
    expect(outputDuration(next)).toBeCloseTo(20.58, 3)
  })

  it('keeps the cuts already in the edit and drops blades left outside', () => {
    const edited = makeProject(undefined, { segments: [seg('s1', 100, 130), seg('s2', 132, 160)], blades: [101, 150] })
    const next = applyRoughCut(edited, [cut('head', 100, 110), cut('filler', 140, 140.5)])
    expect(next.segments.map((s) => s.source)).toEqual([
      { start: 110, end: 130 },
      { start: 132, end: 140 },
      { start: 140.5, end: 160 },
    ])
    expect(next.blades).toEqual([150])
  })

  it('leaves the project as it is with no cut chosen', () => {
    expect(applyRoughCut(WHOLE, [])).toBe(WHOLE)
  })

  it('refuses a result too short to be a clip', () => {
    expect(() => applyRoughCut(WHOLE, [cut('head', 100, 157)])).toThrow(/at least/i)
  })
})
