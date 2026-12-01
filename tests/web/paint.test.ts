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
