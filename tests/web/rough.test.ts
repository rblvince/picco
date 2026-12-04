import { describe, expect, it } from 'vitest'
import type { RoughCut } from '../../src/core/edl/rough.ts'
import { chosenCuts, cutKey, toggleCut } from '../../web/src/lib/editor/rough.ts'

const cut = (reason: RoughCut['reason'], start: number, end: number): RoughCut => ({ reason, span: { start, end } })
const CUTS = [cut('head', 100, 110), cut('pause', 120, 121), cut('tail', 150, 160)]

describe('rough cut choice', () => {
  it('keys a cut by its reason and span, stable across recomputed proposals', () => {
    expect(cutKey(cut('pause', 120, 121))).toBe(cutKey(cut('pause', 120, 121)))
    expect(cutKey(cut('pause', 120, 121))).not.toBe(cutKey(cut('filler', 120, 121)))
  })

  it('chooses every proposed cut but the ones turned off', () => {
    const skipped = toggleCut(new Set(), CUTS[1] as RoughCut)
    expect(chosenCuts(CUTS, skipped)).toEqual([CUTS[0], CUTS[2]])
  })

  it('turns a skipped cut back on, without touching the set it was given', () => {
    const off = toggleCut(new Set(), CUTS[0] as RoughCut)
    const on = toggleCut(off, CUTS[0] as RoughCut)
    expect(on.size).toBe(0)
    expect(off.size).toBe(1)
  })
})
