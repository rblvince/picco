import { describe, expect, it } from 'vitest'
import type { DrawOp } from '../../web/src/lib/editor/draw.ts'
import { paint, type PaintContext, type Scratch } from '../../web/src/lib/editor/paint.ts'

type Call = readonly [string, ...unknown[]]

/** A context that records calls and property writes, in order. */
function recorder(): { ctx: PaintContext; calls: Call[] } {
  const calls: Call[] = []
  const method =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push([name, ...args])
    }
  const props: Record<string, unknown> = {}
  const target = {
    save: method('save'),
    restore: method('restore'),
    setTransform: method('setTransform'),
    rotate: method('rotate'),
    fillRect: method('fillRect'),
    drawImage: method('drawImage'),
    fillText: method('fillText'),
    strokeText: method('strokeText'),
    measureText: (text: string) => ({ width: text.length * 10 }),
  }
  const ctx = new Proxy(target, {
    set(_, key, value) {
      props[String(key)] = value
      calls.push([`=${String(key)}`, value])
      return true
    },
    get(object, key) {
      return key in object ? object[key as keyof typeof object] : props[String(key)]
    },
  }) as unknown as PaintContext
  return { ctx, calls }
}

const SOURCE = {} as CanvasImageSource

const video: DrawOp = {
  kind: 'video',
  id: 'cam',
  src: { x: 10, y: 20, width: 300, height: 200 },
  size: { width: 100, height: 50 },
  x: 270,
  y: 480,
  radians: 0.5,
  opacity: 0.8,
  border: { px: 4, color: '#ffe01a' },
}

describe('paint', () => {
  it('clears to the base colour first', () => {
    const main = recorder()
    const scratch: Scratch = { canvas: { width: 0, height: 0 }, ctx: recorder().ctx }
    paint(main.ctx, scratch, SOURCE, [])
    expect(main.calls).toContainEqual(['=fillStyle', '#121318'])
    expect(main.calls.at(-1)).toEqual(['fillRect', 0, 0, 540, 960])
  })

  it('draws a video centred on its position, rotated, with the border behind it', () => {
    const main = recorder()
    paint(main.ctx, { canvas: { width: 0, height: 0 }, ctx: recorder().ctx }, SOURCE, [video])
    const after = main.calls.slice(main.calls.findIndex((call) => call[0] === 'save'))
    expect(after).toEqual([
      ['save'],
      ['=globalAlpha', 0.8],
      ['setTransform', 1, 0, 0, 1, 270, 480],
      ['rotate', 0.5],
      ['=fillStyle', '#ffe01a'],
      ['fillRect', -54, -29, 108, 58],
      ['drawImage', SOURCE, 10, 20, 300, 200, -50, -25, 100, 50],
      ['restore'],
    ])
  })

  it('skips rotate and border when there are none', () => {
    const main = recorder()
    paint(main.ctx, { canvas: { width: 0, height: 0 }, ctx: recorder().ctx }, SOURCE, [{ ...video, radians: 0, border: null }])
    expect(main.calls.some((call) => call[0] === 'rotate')).toBe(false)
    expect(main.calls.filter((call) => call[0] === 'fillRect')).toHaveLength(1)
  })

  it('shrinks the backdrop into the scratch buffer, then stretches it over the canvas', () => {
    const main = recorder()
    const small = recorder()
    const scratch: Scratch = { canvas: { width: 0, height: 0 }, ctx: small.ctx }
    const backdrop: DrawOp = { kind: 'backdrop', id: 'bg', src: { x: 1, y: 2, width: 3, height: 4 }, buffer: { width: 25, height: 44 } }

    paint(main.ctx, scratch, SOURCE, [backdrop])

    expect(scratch.canvas).toEqual({ width: 25, height: 44 })
    expect(small.calls).toContainEqual(['drawImage', SOURCE, 1, 2, 3, 4, 0, 0, 25, 44])
    expect(main.calls.at(-1)).toEqual(['drawImage', scratch.canvas, 0, 0, 25, 44, 0, 0, 540, 960])
  })
})

describe('texts and shapes', () => {
  const scratch = (): Scratch => ({ canvas: { width: 0, height: 0 }, ctx: recorder().ctx })

  it('fills a shape on the canvas as given', () => {
    const { ctx, calls } = recorder()
    paint(ctx, scratch(), SOURCE, [{ kind: 'rect', id: 'bar', rect: { x: 0, y: 380, width: 540, height: 7 }, color: '#ffe01a' }])
    expect(calls.slice(-2)).toEqual([['=fillStyle', '#ffe01a'], ['fillRect', 0, 380, 540, 7]])
  })

  it('draws a boxed text: the box sized to the text, then the text centred on it', () => {
    const { ctx, calls } = recorder()
    const op: DrawOp = {
      kind: 'text',
      id: 'hook',
      text: 'CIAO',
      x: 270,
      y: 150,
      radians: 0,
      scale: 1,
      opacity: 1,
      look: { size: 20, line: 28, fill: '#ffffff', stroke: null, box: { pad: 5, color: '#000000' } },
    }
    paint(ctx, scratch(), SOURCE, [op])
    expect(calls).toContainEqual(['setTransform', 1, 0, 0, 1, 270, 150])
    expect(calls).toContainEqual(['fillRect', -25, -19, 50, 38])
    expect(calls).toContainEqual(['fillText', 'CIAO', 0, 0])
    expect(calls.some(([name]) => name === 'strokeText')).toBe(false)
  })

  it('outlines a plain text before filling it', () => {
    const { ctx, calls } = recorder()
    const op: DrawOp = {
      kind: 'text',
      id: 't',
      text: 'ok',
      x: 0,
      y: 0,
      radians: 0.2,
      scale: 2,
      opacity: 1,
      look: { size: 10, line: 14, fill: '#ffffff', stroke: { width: 3, color: '#000000' }, box: null },
    }
    paint(ctx, scratch(), SOURCE, [op])
    const names = calls.map(([name]) => name)
    expect(names.indexOf('strokeText')).toBeLessThan(names.indexOf('fillText'))
    expect(calls).toContainEqual(['=font', expect.stringContaining('20px')])
    expect(calls).toContainEqual(['=lineWidth', 12])
  })
})
