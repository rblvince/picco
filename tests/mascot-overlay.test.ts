import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Appearance } from '../src/core/mascot.ts'
import { MASCOT_DIR } from '../src/core/mascot-manifest.ts'
import { mascotChain, mascotInputs } from '../src/infra/mascot-overlay.ts'

const bulboPeak: Appearance = { sheet: 'bulbo', row: 'peak', start: 9.8, end: 11.4, x: 756, y: 1184, scale: 6, loop: true }
const heart: Appearance = { sheet: 'fx', row: 'heart', start: 3, end: 3.5, x: 700, y: 1100, scale: 6, loop: false }
const logo: Appearance = { sheet: 'logo', row: null, start: 11.42, end: 20, x: 60, y: 162, scale: 3, loop: false }
const inputsOf = (args: readonly string[]): string[] => args.flatMap((arg, i) => (arg === '-i' ? [args[i + 1] as string] : []))

describe('mascotInputs', () => {
  it('one looping input per sheet used, in the order bulbo, fx, logo', () => {
    const only = mascotInputs([bulboPeak], 30)
    expect(only).toEqual(['-loop', '1', '-framerate', '30', '-i', join(MASCOT_DIR, 'bulbo.png')])
    expect(inputsOf(mascotInputs([logo, heart, bulboPeak], 30))).toEqual(['bulbo.png', 'fx.png', 'logo.png'].map((f) => join(MASCOT_DIR, f)))
    expect(mascotInputs([], 30)).toEqual([])
  })
})

describe('mascotChain', () => {
  it('crops the row frame by frame, scales it with nearest neighbour and overlays it in its window', () => {
    const chain = mascotChain([bulboPeak], 3, '[base]', '[v]')
    expect(chain.startsWith('[3:v]')).toBe(true)
    expect(chain).toContain(`crop=32:36:'32*mod(floor((t-9.8)*12),10)':72`)
    expect(chain).toContain('scale=iw*6:ih*6:flags=neighbor')
    expect(chain).toContain(`[base]`)
    expect(chain).toContain(`overlay=756:1184:enable='between(t,9.799,11.4)'`)
    expect(chain.endsWith('[v]')).toBe(true)
  })

  it('holds the last frame of a row that plays once', () => {
    const chain = mascotChain([heart], 1, '[base]', '[v]')
    expect(chain).toContain(`crop=12:24:'12*min(floor((t-3)*12),5)':0`)
    expect(chain).not.toContain('mod(')
  })

  it('counts the frames of a step of the hop from its clock, so the row plays on across the steps', () => {
    const step: Appearance = { ...bulboPeak, start: 10.1, end: 10.2, loop: false, clock: 9.8 }
    expect(mascotChain([step], 3, '[base]', '[v]')).toContain("'32*min(floor((t-9.8)*12),9)'")
  })

  it('opens each overlay a hair before its window, so a frame on a boundary is never left without its sprite', () => {
    /** 1071/60 is 17.8499…: an overlay enabled from 17.85 would skip the frame its trimmed branch holds. */
    const steps: Appearance[] = [{ ...bulboPeak, start: 17.75, end: 17.85 }, { ...bulboPeak, start: 17.85, end: 17.95 }]
    const chain = mascotChain(steps, 3, '[base]', '[v]')
    expect(chain).toContain("enable='between(t,17.849,17.95)'")
    expect(chain).toContain('trim=start=17.85:end=17.95')
  })

  it('feeds several uses of one sheet from a single split input', () => {
    const chain = mascotChain([bulboPeak, { ...bulboPeak, row: 'laugh', start: 11.4, end: 13.4 }, heart, logo], 3, '[base]', '[v]')
    expect(chain).toContain('[3:v]split=2')
    expect(chain).toContain('[4:v]')
    expect(chain).toContain('[5:v]')
    expect(chain).toContain(`crop=32:36:'32*mod(floor((t-11.4)*12),8)':108`)
    expect(chain.match(/overlay=/g)).toHaveLength(4)
  })

  it('works each sprite only inside its window and lets the picture run on once it ends', () => {
    const chain = mascotChain([heart, logo], 1, '[base]', '[v]')
    expect(chain).toContain(`[mzfx0]trim=start=3:end=3.5,crop=`)
    expect(chain).toContain(`[mzlogo0]trim=start=11.42:end=20,scale=`)
    expect(chain).not.toContain('shortest=1')
    expect(chain.match(/:eof_action=pass/g)).toHaveLength(2)
  })

  it('passes the picture through when there is nothing to show', () => {
    expect(mascotChain([], 3, '[base]', '[v]')).toBe('[base]null[v]')
  })
})
