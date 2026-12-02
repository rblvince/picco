import { describe, expect, it } from 'vitest'
import type { BackdropLayer } from '../../src/core/edl/types.ts'
import { backdropBuffer, containSize, coverRect, drawPlan, regionRect, type VideoOp } from '../../web/src/lib/editor/draw.ts'
import { deepFreeze, makeProject, rectLayer, still, textLayer, videoLayer } from '../edl/fixtures.ts'

const PROXY = { width: 960, height: 540 }

const backdrop = (blur: number): BackdropLayer => ({
  id: 'bg',
  name: 'bg',
  visible: null,
  locked: false,
  kind: 'backdrop',
  crop: { x: 0, y: 0, width: 1, height: 1 },
  blur,
})

const onlyVideo = (ops: ReturnType<typeof drawPlan>): VideoOp => {
  const op = ops.find((candidate) => candidate.kind === 'video')
  if (!op || op.kind !== 'video') throw new Error('no video op')
  return op
}

describe('rect helpers', () => {
  it('turns crop fractions into video pixels', () => {
    expect(regionRect({ x: 0.5, y: 0.25, width: 0.25, height: 0.5 }, PROXY)).toEqual({ x: 480, y: 135, width: 240, height: 270 })
  })

  it('keeps the centred part with the target aspect, like scale-increase then crop', () => {
    expect(coverRect({ x: 0, y: 0, width: 1920, height: 1080 }, { width: 1080, height: 1920 })).toEqual({
      x: 960 - 303.75,
      y: 0,
      width: 607.5,
      height: 1080,
    })
    expect(coverRect({ x: 0, y: 0, width: 100, height: 100 }, { width: 200, height: 100 })).toEqual({ x: 0, y: 25, width: 100, height: 50 })
  })

  it('fits inside the box keeping the aspect, like scale-decrease', () => {
    expect(containSize({ width: 1920, height: 1080 }, { width: 1080, height: 1080 })).toEqual({ width: 1080, height: 607.5 })
    expect(containSize({ width: 100, height: 400 }, { width: 1080, height: 800 })).toEqual({ width: 200, height: 800 })
  })

  it('shrinks the backdrop buffer as the blur grows, within 4–135 px wide', () => {
    expect(backdropBuffer(1)).toEqual({ width: 135, height: 240 })
    expect(backdropBuffer(10).width).toBe(25)
    expect(backdropBuffer(500).width).toBe(4)
    expect(backdropBuffer(60).width).toBeLessThan(backdropBuffer(20).width)
  })
})

describe('drawPlan', () => {
  it('draws a full-frame cover video at half size, centred', () => {
    const op = onlyVideo(drawPlan(makeProject(), 120, PROXY))
    expect(op.size).toEqual({ width: 540, height: 304 })
    expect(op).toMatchObject({ x: 270, y: 480, radians: 0, opacity: 1, border: null })
    // the 1080×608 box is a hair narrower than 16:9: the source loses a sliver at each side
    expect(op.src.y).toBe(0)
    expect(op.src.height).toBe(540)
    expect(op.src.width).toBeCloseTo((540 * 1080) / 608, 5)
    expect(op.src.x).toBeCloseTo((960 - op.src.width) / 2, 5)
  })

  it('letterboxes a contain video inside its box', () => {
    const project = makeProject([videoLayer('game', { fit: 'contain', box: { width: 1080, height: 1080 } })])
    const op = onlyVideo(drawPlan(project, 120, PROXY))
    expect(op.src).toEqual({ x: 0, y: 0, width: 960, height: 540 })
    expect(op.size).toEqual({ width: 540, height: 303.75 })
  })

  it('follows animated transforms and converts degrees to radians', () => {
    const layer = videoLayer('cam', {
      transform: still({
        x: [
          { t: 110, value: 0, ease: 'linear' },
          { t: 130, value: 1080, ease: 'linear' },
        ],
        rotation: 90,
        opacity: 0.5,
      }),
    })
    const op = onlyVideo(drawPlan(makeProject([layer]), 120, PROXY))
    expect(op.x).toBe(270)
    expect(op.radians).toBeCloseTo(Math.PI / 2)
    expect(op.opacity).toBe(0.5)
  })

  it('pads the border unscaled for a constant scale and scaled for an animated one', () => {
    const border = { px: 8, color: 'yellow' as const }
    const fixed = onlyVideo(drawPlan(makeProject([videoLayer('cam', { border, transform: still({ scale: 2 }) })]), 120, PROXY))
    expect(fixed.border).toEqual({ px: 4, color: '#ffe01a' })
    expect(fixed.size.width).toBe(1080)

    const animated = still({
      scale: [
        { t: 110, value: 2, ease: 'linear' },
        { t: 130, value: 2, ease: 'linear' },
      ],
    })
    const moving = onlyVideo(drawPlan(makeProject([videoLayer('cam', { border, transform: animated })]), 120, PROXY))
    expect(moving.border?.px).toBe(8)
  })

  it('skips hidden, transparent and out-of-range layers', () => {
    const project = makeProject([
      videoLayer('late', { visible: { start: 130, end: 140 } }),
      videoLayer('ghost', { transform: still({ opacity: 0 }) }),
    ])
    expect(drawPlan(project, 120, PROXY)).toEqual([])
    expect(drawPlan(project, 135, PROXY).map((op) => op.id)).toEqual(['late'])
    expect(drawPlan(project, 145, PROXY)).toEqual([])
  })

  it('draws a blurred backdrop over the whole frame and leaves an unblurred one to the base colour', () => {
    const [op] = drawPlan(makeProject([backdrop(10)]), 120, PROXY)
    expect(op).toMatchObject({ kind: 'backdrop', buffer: { width: 25, height: 44 } })
    expect(op?.kind === 'backdrop' && op.src.width).toBeCloseTo(303.75)
    expect(drawPlan(makeProject([backdrop(0)]), 120, PROXY)).toEqual([])
  })

  it('keeps video order and lays texts and shapes over every video, as libass burns them in last', () => {
    const project = makeProject([backdrop(10), videoLayer('game'), rectLayer('bar'), textLayer('hook'), videoLayer('cam')])
    expect(drawPlan(project, 120, PROXY).map((op) => op.id)).toEqual(['bg', 'game', 'cam', 'bar', 'hook'])
  })

  it('draws a shape at half scale in its colour', () => {
    const [op] = drawPlan(makeProject([rectLayer('bar', { color: 'ink' })]), 120, PROXY)
    expect(op).toEqual({ kind: 'rect', id: 'bar', rect: { x: 0, y: 380, width: 540, height: 7 }, color: '#121318' })
  })

  it('draws a text centred on its position with its style and case', () => {
    const project = makeProject([textLayer('hook', { text: 'che colpo', transform: still({ y: 300, rotation: 10, opacity: 0.5 }) })])
    const [op] = drawPlan(project, 120, PROXY)
    expect(op).toMatchObject({ kind: 'text', id: 'hook', text: 'CHE COLPO', x: 270, y: 150, opacity: 0.5, look: { fill: '#ffffff', box: { color: '#000000' } } })
    expect(op?.kind === 'text' && op.radians).toBeCloseTo(Math.PI / 18)
    expect(op?.kind === 'text' && op.look.size).toBeCloseTo(60 * 0.71 * 0.5, 1)
  })

  it('keeps the typed case of a text that is not upper, and skips a faded-out one', () => {
    const lower = makeProject([textLayer('t', { text: 'ciao {x}', upper: false, style: 'plain' })])
    expect(drawPlan(lower, 120, PROXY)[0]).toMatchObject({ text: 'ciao (x)', look: { stroke: { color: '#000000' }, box: null } })
    const gone = makeProject([textLayer('t', { transform: still({ opacity: 0 }) })])
    expect(drawPlan(gone, 120, PROXY)).toEqual([])
  })

  it('draws nothing before the video has a size, and never mutates the project', () => {
    const project = deepFreeze(makeProject())
    expect(drawPlan(project, 120, { width: 0, height: 0 })).toEqual([])
    expect(() => drawPlan(project, 120, PROXY)).not.toThrow()
  })
})
