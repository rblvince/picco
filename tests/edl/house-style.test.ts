import { describe, expect, it } from 'vitest'
import { coldOpenOf } from '../../src/core/edl/cold-open.ts'
import { outputDuration } from '../../src/core/edl/evaluate.ts'
import { houseProject, type HouseInput } from '../../src/core/edl/house-style.ts'
import { ROUGH_REASONS } from '../../src/core/edl/rough.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { speechMap } from '../../src/core/speech.ts'
import type { Word } from '../../src/core/subtitles.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const round = (value: number): number => Math.round(value * 1000) / 1000

/** Eight words of 0.3 s from `start`, the last one closing the sentence. */
function sentence(start: number): Word[] {
  return Array.from({ length: 8 }, (_, i) => {
    const at = start + i * 0.35
    return { text: i === 7 ? 'parola.' : 'parola', start: round(at), end: round(at + 0.3) }
  })
}

/** Sentences with long pauses between them, a shout at 140 s, chatter after it. */
const WORDS: Word[] = [
  ...[102, 112, 120, 128, 136].flatMap(sentence),
  { text: 'NO', start: 140, end: 140.4 },
  { text: 'NO', start: 140.45, end: 141 },
  ...sentence(143),
]
const BASE = makeProject(undefined, { segments: [seg('s1', 100, 160)] })
const CAM = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }
const PRESET = { cam: null, peakAt: 142, heat: [], chatRatio: null }
const SPOKEN: HouseInput = { preset: PRESET, rough: { map: speechMap(WORDS, []), reactionAt: 140, peakAt: 142 } }
const SILENT: HouseInput = { preset: PRESET, rough: null }

describe('houseProject', () => {
  it('finishes every clip the same way: captions, signature, punch-in, zoom cuts and loop', () => {
    for (const input of [SPOKEN, SILENT]) {
      const { finish } = houseProject(BASE, input)
      expect(finish).toMatchObject({ subtitles: true, signature: true, punchIn: true, zoomCuts: true, loop: true })
    }
  })

  it('frames a clip with a facecam as Split and one without as Cinema', () => {
    expect(houseProject(BASE, SILENT).preset).toBe('cinema')
    expect(houseProject(BASE, { ...SILENT, preset: { ...PRESET, cam: CAM } }).preset).toBe('split')
  })

  it('cuts the dead air «Sgrossa» proposes', () => {
    expect(outputDuration(houseProject(BASE, SPOKEN))).toBeLessThan(outputDuration(BASE))
  })

  it('leaves alone the kinds of cut the user always turns off', () => {
    const tuning = { minPause: 0.35, offByDefault: ROUGH_REASONS, samples: 40 }
    const project = houseProject(BASE, { ...SPOKEN, tuning })
    // One unbroken shot from the start: only the loop tail may still tidy its end.
    const body = project.segments.slice(coldOpenOf(project) ? 1 : 0)
    expect(body).toHaveLength(1)
    expect(body[0]!.source.start).toBe(100)
  })

  it('opens on the reaction (cold open) and puts the emphasis on it', () => {
    const project = houseProject(BASE, SPOKEN)
    const open = coldOpenOf(project)
    expect(open).not.toBeNull()
    expect(open!.start).toBeLessThanOrEqual(140)
    expect(open!.end).toBeGreaterThan(140)
    expect(project.emphases).toEqual([140])
  })

  it('gives the edit its 8-bit sounds: the cold open rises into the clip and the emphasis hits', () => {
    const project = houseProject(BASE, SPOKEN)
    const cues = project.audio.cues ?? []
    expect(coldOpenOf(project)).not.toBeNull()
    expect(cues.some((cue) => cue.sound === 'rise')).toBe(true)
    expect(cues).toContainEqual({ at: 140, sound: 'impact' })
  })

  it('without speech: no cuts and no cold open, the emphasis falls on the chat peak', () => {
    const project = houseProject(BASE, SILENT)
    expect(project.segments).toEqual(BASE.segments)
    expect(coldOpenOf(project)).toBeNull()
    expect(project.emphases).toEqual([142])
  })

  it('skips the emphasis when the moment is not in the clip', () => {
    const project = houseProject(BASE, { preset: { ...PRESET, peakAt: 400 }, rough: null })
    expect(project.emphases ?? []).toEqual([])
  })

  it('is a pure recipe: the same clip always gets the same edit, and the base is untouched', () => {
    const before = structuredClone(BASE)
    expect(houseProject(BASE, SPOKEN)).toEqual(houseProject(BASE, SPOKEN))
    expect(BASE).toEqual(before)
  })
})
