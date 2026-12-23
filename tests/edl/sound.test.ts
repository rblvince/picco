import { describe, expect, it } from 'vitest'
import { projectSchema } from '../../src/core/edl/schema.ts'
import { CUT_SOUNDS, cueTimes, MIN_CUE_GAP_SECONDS, proposeCues, SOUND_LEAD_SECONDS, withCues } from '../../src/core/edl/sound.ts'
import { bodyOutputTime } from '../../src/core/edl/rhythm.ts'
import type { ClipProject, Segment } from '../../src/core/edl/types.ts'
import { makeProject } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const cut = makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 115, 118), seg('c', 120, 130)], emphases: [125] })
const withAudioCues = (project: ClipProject, cues: ClipProject['audio']['cues']): ClipProject => ({ ...project, audio: { ...project.audio, cues } })

describe('proposeCues', () => {
  it('puts a whoosh on every jump cut and an impact on every emphasis, in time order', () => {
    expect(proposeCues(cut)).toEqual([
      { at: 120, sound: 'whoosh' },
      { at: 125, sound: 'impact' },
    ])
  })

  it('opens with a rising arpeggio on the cold open seam', () => {
    // A real cold open: the first span is shown again inside the clip proper.
    const opened = makeProject(undefined, { segments: [seg('o', 124, 126), seg('a', 110, 130)] })
    expect(proposeCues(opened)).toEqual([{ at: 110, sound: 'rise' }])
  })

  it('varies the 8-bit cut sound, never the same one twice in a row', () => {
    // Shot changes 3 s apart on the output: all of them keep a sound.
    const jumpy = makeProject(undefined, {
      segments: [seg('a', 110, 113), seg('b', 114, 117), seg('c', 118, 121), seg('d', 122, 125), seg('e', 126, 129)],
    })
    const sounds = proposeCues(jumpy).map((cue) => cue.sound)
    expect(sounds).toHaveLength(4)
    expect(sounds.every((sound) => (CUT_SOUNDS as readonly string[]).includes(sound))).toBe(true)
    expect(new Set(sounds).size).toBe(4)
    expect(sounds.every((sound, i) => i === 0 || sound !== sounds[i - 1])).toBe(true)
  })

  it('keeps sounds apart on the output, the impact first and the cut sounds only in the gaps', () => {
    // Cuts every second, an emphasis in the middle of them.
    const busy = makeProject(undefined, {
      segments: [seg('a', 110, 111), seg('b', 112, 113), seg('c', 114, 115), seg('d', 116, 117), seg('e', 118, 119), seg('f', 120, 121)],
      emphases: [118.5],
    })
    const cues = proposeCues(busy)
    const times = cues.map((cue) => bodyOutputTime(busy, cue.at) ?? Number.NaN)
    expect(cues).toContainEqual({ at: 118.5, sound: 'impact' })
    expect(cues.length).toBeGreaterThan(1)
    expect(times.every((t, i) => i === 0 || t - (times[i - 1] ?? 0) >= MIN_CUE_GAP_SECONDS - 1e-9)).toBe(true)
  })
})

describe('withCues', () => {
  it('replaces the cues in one edit and drops them all with an empty list', () => {
    const next = withCues(cut, proposeCues(cut))
    expect(next.audio.cues).toHaveLength(2)
    expect(next.audio.gainDb).toBe(cut.audio.gainDb)
    expect(withCues(next, []).audio.cues).toBeUndefined()
  })
})

describe('cueTimes', () => {
  it('places each cue on the output, the whoosh centred on its cut', () => {
    const project = withCues(cut, proposeCues(cut))
    expect(cueTimes(project)).toEqual([
      { at: 8 - SOUND_LEAD_SECONDS.whoosh, sound: 'whoosh' },
      { at: 13, sound: 'impact' },
    ])
  })

  it('drops the cues the edit cuts out and never starts before the clip', () => {
    const project = withAudioCues(cut, [
      { at: 119, sound: 'impact' },
      { at: 110, sound: 'whoosh' },
    ])
    expect(cueTimes(project)).toEqual([{ at: 0, sound: 'whoosh' }])
  })
})

describe('cut moments and duplicates', () => {
  it('proposes no impact for an emphasis the edit cuts out', () => {
    const lost = { ...cut, emphases: [119, 125] }
    expect(proposeCues(lost).filter((c) => c.sound === 'impact')).toEqual([{ at: 125, sound: 'impact' }])
  })

  it('places the same sound at the same instant once', () => {
    const twice = withAudioCues(cut, [
      { at: 125, sound: 'impact' },
      { at: 125, sound: 'impact' },
      { at: 125, sound: 'whoosh' },
    ])
    expect(cueTimes(twice).map((c) => c.sound)).toEqual(['whoosh', 'impact'])
  })
})

describe('schema', () => {
  it('accepts cues inside the source and refuses unknown sounds or times outside it', () => {
    expect(projectSchema.safeParse(withAudioCues(cut, [{ at: 120, sound: 'whoosh' }])).success).toBe(true)
    expect(projectSchema.safeParse(withAudioCues(cut, [{ at: 170, sound: 'whoosh' }])).success).toBe(false)
    expect(projectSchema.safeParse({ ...cut, audio: { ...cut.audio, cues: [{ at: 120, sound: 'boing' }] } }).success).toBe(false)
  })
})
