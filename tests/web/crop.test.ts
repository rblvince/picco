import { describe, expect, it } from 'vitest'
import { backdropRatio, cropRatio, croppable, dragCrop, setCrop, smallestOnTop } from '../../web/src/lib/editor/crop.ts'
import { makeProject, rectLayer, SOURCE, videoLayer } from '../edl/fixtures.ts'

const backdrop = {
  id: 'backdrop',
  name: 'Sfondo',
  visible: null,
  locked: false,
  kind: 'backdrop' as const,
  crop: { x: 0, y: 0, width: 1, height: 1 },
  blur: 10,
}

describe('cropRatio', () => {
  it('gives the width/height of the crop, in source fractions, that fills the layer box', () => {
    // A 1080×608 box over a 1920×1080 source: 1080/608 × 1080/1920 ≈ 1.
    const ratio = cropRatio(videoLayer('game'), SOURCE)
    expect(ratio).toBeCloseTo((1080 / 608) * (1080 / 1920), 6)
  })

  it('locks a backdrop to the 9:16 output', () => {
    expect(backdropRatio(SOURCE)).toBeCloseTo((1080 / 1920) * (1080 / 1920), 6)
  })
})

describe('croppable', () => {
  it('lists the unlocked video and backdrop layers, top first', () => {
    const project = makeProject([backdrop, videoLayer('game'), rectLayer('bar'), videoLayer('cam', { locked: true })])
    expect(croppable(project).map((layer) => layer.id)).toEqual(['game', 'backdrop'])
  })
})

describe('smallestOnTop', () => {
  it('paints wider crops first so a crop inside another can still be grabbed', () => {
    const game = videoLayer('game')
    const cam = { ...videoLayer('cam'), crop: { x: 0.5, y: 0.4, width: 0.2, height: 0.25 } }
    const project = makeProject([game, cam])

    expect(smallestOnTop(croppable(project)).map((layer) => layer.id)).toEqual(['game', 'cam'])
    expect(smallestOnTop([game, cam]).map((layer) => layer.id)).toEqual(['game', 'cam'])
  })
})

describe('dragCrop', () => {
  const start = { x: 0.1, y: 0.1, width: 0.4, height: 0.2 }

  it('moves inside the frame', () => {
    expect(dragCrop(start, 'move', 0.9, 0.05, { ratio: 2, free: false })).toEqual({ x: 0.6, y: 0.15, width: 0.4, height: 0.2 })
  })

  it('resizes freely when the ratio is unlocked', () => {
    expect(dragCrop(start, 'resize', 0.1, 0.3, { ratio: 2, free: true })).toEqual({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 })
  })

  it('keeps the ratio while resizing, following the horizontal drag', () => {
    const next = dragCrop(start, 'resize', 0.2, 0.9, { ratio: 2, free: false })
    expect(next.width).toBeCloseTo(0.6, 6)
    expect(next.height).toBeCloseTo(0.3, 6)
  })

  it('stops a locked resize at the frame edge without breaking the ratio', () => {
    const next = dragCrop({ x: 0.1, y: 0.7, width: 0.2, height: 0.1 }, 'resize', 0.8, 0, { ratio: 2, free: false })
    expect(next.height).toBeCloseTo(0.3, 6)
    expect(next.width).toBeCloseTo(0.6, 6)
  })

  it('never shrinks a locked crop below the minimum size', () => {
    const next = dragCrop(start, 'resize', -1, 0, { ratio: 0.5, free: false })
    expect(next.width).toBeGreaterThanOrEqual(0.05)
    expect(next.height).toBeCloseTo(next.width / 0.5, 6)
  })
})

describe('setCrop', () => {
  it('replaces the crop of a video or backdrop layer', () => {
    const project = makeProject([backdrop, videoLayer('game')])
    const crop = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
    const next = setCrop(project, 'backdrop', crop)
    expect(next.layers[0]).toMatchObject({ crop })
    expect(next.layers[1]).toBe(project.layers[1])
  })

  it('leaves the project alone for a locked layer or one without a crop', () => {
    const project = makeProject([videoLayer('cam', { locked: true }), rectLayer('bar')])
    const crop = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
    expect(setCrop(project, 'cam', crop)).toBe(project)
    expect(setCrop(project, 'bar', crop)).toBe(project)
  })
})
