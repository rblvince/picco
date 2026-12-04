import { describe, expect, it } from 'vitest'
import { applyEase, evaluate, outputDuration, valueAt, vodTimeAt } from '../../src/core/edl/evaluate.ts'
import type { Keyframe } from '../../src/core/edl/types.ts'
import { cutsOf, makeProject, rectLayer, still, textLayer, videoLayer } from './fixtures.ts'

const kf = (t: number, value: number, ease: Keyframe['ease'] = 'linear'): Keyframe => ({ t, value, ease })

describe('applyEase', () => {
  it.each([
    ['linear', 0.5, 0.5],
    ['easeIn', 0.5, 0.25],
    ['easeOut', 0.5, 0.75],
    ['easeInOut', 0.5, 0.5],
    ['easeInOut', 0.25, 0.15625],
    ['hold', 0.99, 0],
  ] as const)('%s at u=%s gives %s', (ease, u, expected) => {
    expect(applyEase(ease, u)).toBeCloseTo(expected, 10)
  })

  it('maps the edges to 0 and 1 for every continuous curve, clamping u outside [0, 1]', () => {
    ;(['linear', 'easeIn', 'easeOut', 'easeInOut'] as const).forEach((ease) => {
      expect(applyEase(ease, 0)).toBe(0)
      expect(applyEase(ease, 1)).toBe(1)
      expect(applyEase(ease, -3)).toBe(0)
      expect(applyEase(ease, 7)).toBe(1)
    })
  })
})

describe('valueAt', () => {
  it('returns a constant as is', () => {
    expect(valueAt(42, 120)).toBe(42)
  })

  it('holds the first value before and the last value after the keyframes', () => {
    const kfs = [kf(110, 0), kf(120, 100)]
    expect(valueAt(kfs, 100)).toBe(0)
    expect(valueAt(kfs, 150)).toBe(100)
    expect(valueAt([kf(120, 7)], 0)).toBe(7)
  })

  it('interpolates with the ease of the starting keyframe', () => {
    expect(valueAt([kf(110, 0, 'linear'), kf(120, 100, 'easeIn')], 115)).toBeCloseTo(50)
    expect(valueAt([kf(110, 0, 'easeOut'), kf(120, 100, 'linear')], 115)).toBeCloseTo(75)
    expect(valueAt([kf(110, 0, 'hold'), kf(120, 100)], 119.9)).toBe(0)
  })

  it('lands exactly on each keyframe value, picking the right segment among many', () => {
    const kfs = [kf(110, 0), kf(112, 10), kf(116, -10, 'easeInOut'), kf(120, 30)]
    kfs.forEach((k) => expect(valueAt(kfs, k.t)).toBe(k.value))
    expect(valueAt(kfs, 114)).toBeCloseTo(0)
    expect(valueAt(kfs, 118)).toBeCloseTo(10)
  })
})

describe('evaluate', () => {
  it('resolves every layer in stack order with its transform at t', () => {
    const scale = [kf(110, 1, 'easeOut'), kf(120, 2)]
    const project = makeProject([videoLayer('game', { transform: still({ scale }) }), textLayer('title'), rectLayer('bar')])
    const [game, title, bar] = evaluate(project, 115)
    expect(game).toMatchObject({ id: 'game', kind: 'video', visible: true, transform: { x: 540, y: 960, rotation: 0, opacity: 1 } })
    expect(game?.transform?.scale).toBeCloseTo(1.75)
    expect(title).toMatchObject({ id: 'title', kind: 'text', transform: { y: 300 } })
    expect(bar).toEqual({ id: 'bar', kind: 'rect', visible: true, transform: null })
  })

  it('hides a layer outside its visible span (end exclusive) and outside the range', () => {
    const project = makeProject([videoLayer('pip', { visible: { start: 115, end: 120 } })])
    expect(evaluate(project, 114.9)[0]?.visible).toBe(false)
    expect(evaluate(project, 115)[0]?.visible).toBe(true)
    expect(evaluate(project, 120)[0]?.visible).toBe(false)
    expect(evaluate(makeProject(), 141)[0]?.visible).toBe(false)
  })

  it('treats a layer at zero opacity as present but transparent', () => {
    const project = makeProject([videoLayer('g', { transform: still({ opacity: [kf(110, 0), kf(111, 1)] }) })])
    expect(evaluate(project, 110)[0]).toMatchObject({ visible: true, transform: { opacity: 0 } })
  })
})

describe('output time', () => {
  const project = makeProject(undefined, cutsOf([{ start: 115, end: 120 }]))

  it('measures the clip after the cuts', () => {
    expect(outputDuration(project)).toBe(25)
    expect(outputDuration(makeProject())).toBe(30)
  })

  it('maps output seconds back to VOD seconds, jumping over the cuts', () => {
    expect(vodTimeAt(project, 0)).toBe(110)
    expect(vodTimeAt(project, 4.5)).toBe(114.5)
    expect(vodTimeAt(project, 5)).toBe(120)
    expect(vodTimeAt(project, 24.9)).toBeCloseTo(139.9)
  })

  it('returns null outside the edited clip', () => {
    expect(vodTimeAt(project, -0.1)).toBeNull()
    expect(vodTimeAt(project, 25)).toBeNull()
  })
})
