import { describe, expect, it } from 'vitest'
import { withCues } from '../../src/core/edl/sound.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { proposeSounds, soundSummary } from '../../web/src/lib/editor/sound.ts'
import { makeProject } from '../edl/fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const CUT = makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 120, 130)], emphases: [112, 125] })

describe('proposeSounds', () => {
  it('lays the default sound design over the edit', () => {
    expect(proposeSounds(CUT).audio.cues).toEqual([
      { at: 112, sound: 'impact' },
      { at: 120, sound: 'whoosh' },
      { at: 125, sound: 'impact' },
    ])
  })

  it('says so in Italian when the edit has nothing to underline', () => {
    expect(() => proposeSounds(makeProject())).toThrow(/Nessun taglio né enfasi/)
  })
})

describe('soundSummary', () => {
  it('counts the cues by sound, in Italian', () => {
    expect(soundSummary(makeProject())).toBe('Nessun suono')
    expect(soundSummary(proposeSounds(CUT))).toBe('1 stacco · 2 impatti')
    expect(soundSummary(withCues(CUT, [{ at: 112, sound: 'impact' }]))).toBe('1 impatto')
    const mixed = withCues(CUT, [{ at: 110, sound: 'rise' }, { at: 120, sound: 'zip' }, { at: 121, sound: 'whoosh' }])
    expect(soundSummary(mixed)).toBe('2 stacchi · 1 apertura')
  })
})
