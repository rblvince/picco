import { describe, expect, it } from 'vitest'
import { EDL_STYLES, layerLines } from '../../src/core/edl/compileAss.ts'
import type { Keyframe, TextLayer } from '../../src/core/edl/types.ts'
import { cutsOf, makeProject, rectLayer, still, textLayer, videoLayer } from './fixtures.ts'

const kf = (t: number, value: number, ease: Keyframe['ease'] = 'linear'): Keyframe => ({ t, value, ease })
const textOf = (overrides: Partial<TextLayer>, project = {}): string =>
  layerLines(makeProject([textLayer('t', overrides)], project))[0] as string

describe('layerLines — shapes', () => {
  it('draws a shape as a filled rectangle, for the whole clip, and skips the video layers', () => {
    expect(layerLines(makeProject([videoLayer('g'), rectLayer('bar')]))).toEqual([
      'Dialogue: 1,0:00:00.00,0:00:30.00,Plain,,0,0,0,,{\\an7\\pos(0,760)\\bord0\\shad0\\c&H1AE0FF&\\p1}m 0 0 l 1080 0 1080 14 0 14',
    ])
  })

  it('paints ink and paper shapes', () => {
    const lines = layerLines(makeProject([rectLayer('a', { color: 'ink' }), rectLayer('b', { color: 'paper' })]))
    expect(lines[0]).toContain('\\c&H181312&')
    expect(lines[1]).toContain('\\c&HFFFFFF&')
  })
})

describe('layerLines — texts', () => {
  it('centres a text on x/y in its style', () => {
    expect(textOf({})).toBe('Dialogue: 1,0:00:00.00,0:00:30.00,Hook,,0,0,0,,{\\an5\\pos(540,300)}CHE COLPO')
    expect(textOf({ style: 'label' })).toContain(',Tag,,')
    expect(textOf({ style: 'plain' })).toContain(',Plain,,')
  })

  it('keeps the case when upper is off', () => {
    expect(textOf({ upper: false })).toMatch(/\}Che colpo$/)
  })

  it('applies a constant scale and rotation, clockwise like the video layers', () => {
    expect(textOf({ transform: still({ y: 300, scale: 1.5, rotation: 15 }) })).toContain('\\fscx150\\fscy150\\frz-15')
  })

  it('moves between two keyframes, timed from the line start', () => {
    const transform = still({ x: [kf(112, 100), kf(114, 540)], y: [kf(112, 300), kf(114, 400)] })
    expect(textOf({ transform })).toContain('\\move(100,300,540,400,2000,4000)')
    expect(textOf({ transform, visible: { start: 111, end: 130 } })).toContain('\\move(100,300,540,400,1000,3000)')
    expect(textOf({ transform: still({ x: [kf(112, 100), kf(114, 540)], y: 300 }) })).toContain('\\move(100,300,540,300,2000,4000)')
  })

  it('jumps at the end of a hold, and treats one keyframe as a constant', () => {
    expect(textOf({ transform: still({ x: [kf(112, 100, 'hold'), kf(114, 540)], y: 300 }) })).toContain('\\move(100,300,540,300,3967,4000)')
    expect(textOf({ transform: still({ x: [kf(112, 100)], y: 300 }) })).toContain('\\pos(100,300)')
  })

  it('writes opacity as alpha or as one fade in and one fade out', () => {
    expect(textOf({ transform: still({ y: 300, opacity: 0.5 }) })).toContain('\\alpha&H80&')
    const inOut = [kf(110, 0), kf(111, 1), kf(130, 1, 'hold'), kf(135, 0)]
    expect(textOf({ transform: still({ y: 300, opacity: inOut }) })).toContain('\\fade(255,0,255,0,1000,24967,25000)')
    expect(textOf({ transform: still({ y: 300, opacity: [kf(110, 1), kf(112, 0)] }) })).toContain('\\fade(0,0,255,0,0,0,2000)')
    expect(textOf({ transform: still({ y: 300, opacity: [kf(110, 0), kf(111, 1)] }) })).toContain('\\fade(255,0,0,0,1000,1000,1000)')
  })
})

describe('layerLines — time', () => {
  it('shows a layer only in its visible span, in output time, and drops it when cut away', () => {
    const cuts = cutsOf([{ start: 115, end: 120 }])
    expect(textOf({ visible: { start: 118, end: 125 } }, cuts)).toMatch(/^Dialogue: 1,0:00:05.00,0:00:10.00,/)
    expect(layerLines(makeProject([textLayer('t', { visible: { start: 116, end: 119 } })], cuts))).toEqual([])
  })

  it('keeps the project layer order', () => {
    const lines = layerLines(makeProject([rectLayer('bar'), textLayer('t')]))
    expect(lines[0]).toContain('\\p1}')
    expect(lines[1]).toContain('CHE COLPO')
  })
})

describe('EDL_STYLES', () => {
  it('adds the plain text style; hook and label reuse the signature styles', () => {
    expect(EDL_STYLES).toEqual([expect.stringMatching(/^Style: Plain,Arial Black,/)])
  })
})
