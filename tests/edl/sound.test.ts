import { describe, expect, it } from 'vitest'
import { projectSchema } from '../../src/core/edl/schema.ts'
import { cueTimes, proposeCues, SOUND_LEAD_SECONDS, withCues } from '../../src/core/edl/sound.ts'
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

  it('whooshes on the cold open seam too', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 124, 126), seg('a', 110, 115)] })
    expect(proposeCues(opened)).toEqual([{ at: 110, sound: 'whoosh' }])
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
