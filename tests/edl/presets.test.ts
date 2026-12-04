import { describe, expect, it } from 'vitest'
import { projectSchema } from '../../src/core/edl/schema.ts'
import { applyClassic, applyPreset, camRegionOf, chatRatio, DEFAULT_CAM, focusTooSoft, presetCam, type PresetContext } from '../../src/core/edl/presets.ts'
import type { Layer, VideoLayer } from '../../src/core/edl/types.ts'
import { SAFE_ZONES } from '../../src/core/edl/safe-zones.ts'
import { cutsOf, deepFreeze, makeProject, rangeOf, textLayer, videoLayer } from './fixtures.ts'

const CAM = { x: 0.7, y: 0.6, width: 0.3, height: 0.4 }
const ctx = (overrides: Partial<PresetContext> = {}): PresetContext => ({
  cam: CAM,
  peakAt: 130,
  heat: [
    { at: 0, level: 0.1 },
    { at: 20, level: 0.9 },
    { at: 40, level: 0.3 },
  ],
  chatRatio: 7,
  ...overrides,
})

const video = (layers: readonly Layer[], id: string): VideoLayer => {
  const layer = layers.find((candidate) => candidate.id === id)
  if (layer?.kind !== 'video') throw new Error(`no video ${id}`)
  return layer
}

const valid = (project: unknown): void => {
  const checked = projectSchema.safeParse(project)
  expect(checked.success ? 'ok' : checked.error.issues[0]?.message).toBe('ok')
}

describe('applyPreset: split', () => {
  it('stacks the cam over the game with a yellow divider, and pins the hook label on it', () => {
    const project = deepFreeze(makeProject([videoLayer('game'), textLayer('t')]))
    const next = applyPreset(project, 'split', ctx())
    expect(next.layers.map((layer) => layer.id)).toEqual(['game', 'cam', 'divider'])
    expect(video(next.layers, 'cam')).toMatchObject({ crop: CAM, fit: 'cover', box: { width: 1080, height: 760 }, transform: { x: 540, y: 380 } })
    expect(video(next.layers, 'game')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 1146 }, transform: { y: 1347 } })
    expect(next.layers[2]).toMatchObject({ kind: 'rect', color: 'yellow', box: { x: 0, y: 760, width: 1080, height: 14 } })
    expect(next.finish.hookSlot).toEqual({ x: 540, y: 767, style: 'label' })
    expect(next.preset).toBe('split')
    expect({ segments: next.segments, audio: next.audio, revision: next.revision }).toEqual({
      segments: project.segments,
      audio: project.audio,
      revision: project.revision,
    })
    valid(next)
  })

  it('needs the cam region', () => {
    expect(() => applyPreset(makeProject(), 'split', ctx({ cam: null }))).toThrow(/cam/i)
  })
})

describe('applyPreset: cinema', () => {
  it('frames the 16:9 game between two yellow rules over a plain ground', () => {
    const next = applyPreset(makeProject(), 'cinema', ctx({ cam: null }))
    expect(next.layers[0]).toMatchObject({ kind: 'backdrop', blur: 0 })
    expect(video(next.layers, 'game')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 608 }, transform: { x: 540, y: 860 } })
    const rules = next.layers.filter((layer) => layer.kind === 'rect' && layer.id.startsWith('rule'))
    expect(rules.map((rule) => rule.kind === 'rect' && rule.box)).toEqual([
      { x: 0, y: 550, width: 1080, height: 6 },
      { x: 0, y: 1164, width: 1080, height: 6 },
    ])
    expect(next.finish.hookSlot.style).toBe('hook')
    valid(next)
  })

  it('draws the chat heat as a strip of bars, tallest where the chat peaked, and labels the ratio', () => {
    const next = applyPreset(makeProject(), 'cinema', ctx({ cam: null }))
    const bars = next.layers.flatMap((layer) => (layer.kind === 'rect' && layer.id.startsWith('heat') ? [layer.box] : []))
    expect(bars.length).toBe(12)
    const heights = bars.map((box) => box.height)
    expect(heights[9]).toBe(Math.max(...heights))
    expect(heights[0]).toBeLessThan(heights[9] as number)
    expect(new Set(bars.map((box) => box.y + box.height)).size).toBe(1)
    expect(next.layers.find((layer) => layer.kind === 'text')).toMatchObject({ text: 'CHAT ×7', style: 'label' })
  })

  it('leaves out the label when the run has no ratio, and the strip when it has no heat', () => {
    const next = applyPreset(makeProject(), 'cinema', ctx({ cam: null, chatRatio: null, heat: [] }))
    expect(next.layers.some((layer) => layer.kind === 'text' || layer.id.startsWith('heat'))).toBe(false)
    valid(next)
  })
})

describe('applyPreset: focus', () => {
  it('fills the frame with the cam and pops the game in as a bordered picture at the peak', () => {
    const next = applyPreset(makeProject(), 'focus', ctx())
    expect(next.layers.map((layer) => layer.id)).toEqual(['cam', 'game'])
    expect(video(next.layers, 'cam')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 1920 } })
    const game = video(next.layers, 'game')
    expect(game).toMatchObject({ box: { width: 520, height: 292 }, border: { px: 6, color: 'yellow' }, visible: { start: 129.7, end: 140 } })
    expect(game.transform.scale).toEqual([
      { t: 129.7, value: 0.6, ease: 'easeOut' },
      { t: 130, value: 1, ease: 'linear' },
    ])
    expect(game.transform.opacity).toEqual([
      { t: 129.7, value: 0, ease: 'linear' },
      { t: 130, value: 1, ease: 'linear' },
    ])
    valid(next)
  })

  it('keeps the pop-in inside the range when the peak sits at its edge', () => {
    const game = video(applyPreset(makeProject(), 'focus', ctx({ peakAt: 110.1 })).layers, 'game')
    expect(game.visible?.start).toBe(110)
    expect(Array.isArray(game.transform.scale) && game.transform.scale[0]?.t).toBe(110)
  })

  it('never rounds a pop-in keyframe outside a range that does not start on a millisecond', () => {
    const range = { start: 110.0004, end: 139.9996 }
    for (const peakAt of [110.1, 150]) {
      const game = video(applyPreset(makeProject(undefined, rangeOf(range)), 'focus', ctx({ peakAt })).layers, 'game')
      const times = Array.isArray(game.transform.scale) ? game.transform.scale.map((key) => key.t) : []
      expect(times.every((t) => t >= range.start && t <= range.end)).toBe(true)
      expect(game.visible?.start).toBeGreaterThanOrEqual(range.start)
    }
  })

  it('warns when the cam region is too short to fill the frame sharply', () => {
    const source = makeProject().source
    expect(focusTooSoft({ ...CAM, height: 0.5 }, source)).toBe(true)
    expect(focusTooSoft({ ...CAM, height: 0.7 }, source)).toBe(false)
  })
})

describe('applyClassic', () => {
  it('rebuilds the layers of a legacy format and keeps the edit', () => {
    const project = makeProject([videoLayer('game')], cutsOf([{ start: 110, end: 112 }]))
    const next = applyClassic(project, { kind: 'pip', cam: CAM })
    expect(next.layers.map((layer) => layer.id)).toEqual(['game', 'cam'])
    expect(next.preset).toBe('pip')
    expect(next.segments).toEqual(project.segments)
    expect(next.finish).toEqual(project.finish)
    valid(next)
  })
})

describe('chatRatio', () => {
  const buckets = [1, 2, 2, 3, 40, 2].map((messages, i) => ({ start: i * 10, messages }))
  it('compares the busiest bucket in the range with the run median, rounded', () => {
    expect(chatRatio(buckets, { start: 30, end: 50 })).toBe(20)
  })

  it('is null without chat', () => {
    expect(chatRatio([], { start: 0, end: 10 })).toBeNull()
    expect(chatRatio(buckets.map((b) => ({ ...b, messages: 0 })), { start: 0, end: 60 })).toBeNull()
  })
})

describe('camRegionOf', () => {
  it('takes the cam of the clip layout first, then a cam layer of the project', () => {
    const project = makeProject([videoLayer('game'), videoLayer('cam', { crop: { x: 0, y: 0, width: 0.2, height: 0.3 } })])
    expect(camRegionOf(project, { kind: 'facecam', cam: CAM })).toEqual(CAM)
    expect(camRegionOf(project, { kind: 'blur' })).toEqual({ x: 0, y: 0, width: 0.2, height: 0.3 })
    expect(camRegionOf(makeProject(), null)).toBeNull()
  })
})

describe('presets and the TikTok safe zones', () => {
  const OUT = { width: 1080, height: 1920 }
  const insideColumn = (box: { x: number; y: number; width: number; height: number }): boolean =>
    box.x + box.width <= OUT.width - SAFE_ZONES.right && box.x >= SAFE_ZONES.left
  const boxOf = (layer: Layer): { x: number; y: number; width: number; height: number } | null => {
    if (layer.kind === 'rect') return layer.box
    if (layer.kind !== 'video') return null
    const { x, y } = layer.transform
    if (typeof x !== 'number' || typeof y !== 'number') return null
    return { x: x - layer.box.width / 2, y: y - layer.box.height / 2, width: layer.box.width, height: layer.box.height }
  }

  it.each(['split', 'cinema', 'focus'] as const)('%s keeps its small boxes and the hook clear of the TikTok buttons', (preset) => {
    const next = applyPreset(makeProject(), preset, ctx())
    const small = next.layers.flatMap((layer) => {
      const box = boxOf(layer)
      return box && box.width < OUT.width ? [box] : []
    })
    expect(small.filter((box) => !insideColumn(box))).toEqual([])
    const { y } = next.finish.hookSlot
    expect(y).toBeGreaterThanOrEqual(SAFE_ZONES.top)
    expect(y).toBeLessThanOrEqual(OUT.height - SAFE_ZONES.bottom)
  })
})

describe('presetCam', () => {
  it('uses the marked facecam when there is one', () => {
    expect(presetCam(makeProject(), { kind: 'facecam', cam: CAM })).toEqual({ region: CAM, guessed: false })
  })

  it('guesses a top-right facecam when none was marked, so Split and Focus stay available', () => {
    const cam = presetCam(makeProject(), null)

    expect(cam).toEqual({ region: DEFAULT_CAM, guessed: true })
    expect(applyPreset(makeProject(), 'split', ctx({ cam: cam.region })).preset).toBe('split')
  })

  it('still calls it a guess after Split built the cam layer on it, until the user moves it', () => {
    const built = applyPreset(makeProject(), 'split', ctx({ cam: DEFAULT_CAM }))

    expect(presetCam(built, { kind: 'blur' }).guessed).toBe(true)
  })
})
