import { describe, expect, it } from 'vitest'
import { FRAME_H, FRAME_W } from '../src/core/ass.ts'
import { CAPTION_FLOOR, rateAnchor, TEXT_RIGHT } from '../src/core/chat-panel.ts'
import { BADGE_AT, badgeLanding } from '../src/core/diretta.ts'
import { SAFE_ZONES } from '../src/core/edl/safe-zones.ts'
import { loadManifest } from '../src/core/mascot-manifest.ts'
import { type Appearance, type MascotInput, mascotTimeline, PEAK_LEAD, PEAK_TAIL, SCALE } from '../src/core/mascot.ts'

const manifest = loadManifest()
const base: MascotInput = { duration: 20, peakSeconds: 10, rate: [], stampAt: { x: 540, y: 900 }, badgeAt: BADGE_AT }
const run = (over: Partial<MascotInput> = {}): Appearance[] => mascotTimeline({ ...base, ...over })
const bulbo = (out: readonly Appearance[]): Appearance[] => out.filter((a) => a.sheet === 'bulbo').sort((a, b) => a.start - b.start)
const fx = (out: readonly Appearance[], ...rows: string[]): Appearance[] => out.filter((a) => a.sheet === 'fx' && rows.includes(a.row as string))
const ALL_FX = ['heart', 'arrow', 'bolt', 'spark', 'plus']

function expectTiling(out: readonly Appearance[], duration: number): void {
  const windows = bulbo(out)
  expect(windows.length).toBeGreaterThan(0)
  expect(windows[0]?.start).toBe(0)
  expect(windows.at(-1)?.end).toBe(duration)
  windows.forEach((w, k) => {
    expect(w.end - w.start).toBeGreaterThan(0)
    if (k > 0) expect(w.start).toBe(windows[k - 1]?.end)
  })
}

function expectInSafeZones(a: Appearance, cell: { w: number; h: number }): void {
  expect(a.x).toBeGreaterThanOrEqual(SAFE_ZONES.left)
  expect(a.y).toBeGreaterThanOrEqual(SAFE_ZONES.top)
  expect(a.x + cell.w * a.scale).toBeLessThanOrEqual(FRAME_W - SAFE_ZONES.right)
  expect(a.y + cell.h * a.scale).toBeLessThanOrEqual(FRAME_H - SAFE_ZONES.bottom)
}

/** Steps at 2 msg/s with a run at 4 between 5 and 7 s: median 2. */
const hypeRate = [
  { at: 0, count: 2 }, { at: 1, count: 2 }, { at: 2, count: 2 }, { at: 3, count: 2 }, { at: 4, count: 2 },
  { at: 5, count: 4 }, { at: 6, count: 4 }, { at: 7, count: 2 }, { at: 8, count: 2 },
]

describe('mascotTimeline', () => {
  it('bulbo windows tile the clip without gaps or overlaps', () => {
    expectTiling(run({ rate: hypeRate }), 20)
  })

  it('peak window runs from peak-0.2 to peak+1.4, then laugh for 2 s', () => {
    const windows = bulbo(run())
    const peak = windows.filter((w) => w.row === 'peak')
    const laugh = windows.find((w) => w.row === 'laugh')
    expect([peak[0]?.start, peak.at(-1)?.end]).toEqual([10 - PEAK_LEAD, 10 + PEAK_TAIL])
    expect([laugh?.start, laugh?.end]).toEqual([11.4, 13.4])
  })

  it('hype when the rate reaches 1.5x the median', () => {
    const hype = bulbo(run({ rate: hypeRate })).find((w) => w.row === 'hype')
    expect(hype?.start).toBeLessThanOrEqual(5)
    expect(hype?.end).toBeGreaterThanOrEqual(7)
  })

  it('empty or flat chat stays idle', () => {
    const flat = [0, 1, 2, 3, 4, 5].map((at) => ({ at, count: 3 }))
    for (const rate of [[], flat]) {
      const out = run({ rate, peakSeconds: null })
      expect(bulbo(out).map((w) => w.row)).toEqual(['idle'])
      expect(fx(out, 'heart', 'arrow')).toEqual([])
    }
  })

  it('no peak: no peak/laugh rows, no bolts, no logo', () => {
    for (const peakSeconds of [null, 20, 25]) {
      const out = run({ peakSeconds, rate: hypeRate })
      expect(bulbo(out).some((w) => w.row === 'peak' || w.row === 'laugh')).toBe(false)
      expect(fx(out, 'bolt', 'spark')).toEqual([])
      expect(out.some((a) => a.sheet === 'logo')).toBe(false)
      expectTiling(out, 20)
    }
  })

  it('peak at the edges is clamped', () => {
    for (const peakSeconds of [0.1, 19.5]) {
      const out = run({ peakSeconds, rate: hypeRate })
      expectTiling(out, 20)
      for (const a of out) {
        expect(a.start).toBeGreaterThanOrEqual(0)
        expect(a.end).toBeLessThanOrEqual(20)
        expect(a.end).toBeGreaterThan(a.start)
      }
    }
  })

  it('clip shorter than 1 s', () => {
    const out = run({ duration: 0.6, peakSeconds: 0.3, rate: [{ at: 0, count: 1 }, { at: 0.2, count: 5 }] })
    expectTiling(out, 0.6)
    expect(out.every((a) => a.end > a.start)).toBe(true)
    expect(run({ duration: 0 })).toEqual([])
  })

  it('never more than 3 fx alive outside the peak window', () => {
    const busy = Array.from({ length: 80 }, (_, k) => ({ at: k * 0.25, count: k % 2 === 0 ? 2 : 2 + k }))
    const out = run({ rate: busy })
    const effects = fx(out, ...ALL_FX)
    for (let t = 0; t < 20; t += 0.05) {
      if (t >= 10 - PEAK_LEAD && t < 10 + PEAK_TAIL) continue
      expect(effects.filter((a) => a.start <= t && t < a.end).length).toBeLessThanOrEqual(3)
    }
  })

  it('hearts and arrows never rise over the captions: their highest pixel stays under the caption floor', () => {
    const rising = fx(run({ rate: hypeRate }), 'heart', 'arrow')
    expect(rising.length).toBeGreaterThan(0)
    /** The arrow's first lit row in fx.png is row 2, the heart's row 4. */
    rising.forEach((a) => expect(a.y + 2 * a.scale).toBeGreaterThanOrEqual(CAPTION_FLOOR))
  })

  it('4 to 6 bolts/sparks around the stamp at the peak', () => {
    const sparks = fx(run(), 'bolt', 'spark')
    expect(sparks.length).toBeGreaterThanOrEqual(4)
    expect(sparks.length).toBeLessThanOrEqual(6)
    for (const a of sparks) {
      const cx = a.x + (manifest.fx.cell.w * a.scale) / 2
      const cy = a.y + (manifest.fx.cell.h * a.scale) / 2
      expect(Math.hypot(cx - base.stampAt.x, cy - base.stampAt.y)).toBeLessThanOrEqual(260)
      expectInSafeZones(a, manifest.fx.cell)
    }
  })

  it('logo appears at badgeAt from badgeLanding(peak) to the end', () => {
    const logos = run().filter((a) => a.sheet === 'logo')
    expect(logos).toHaveLength(1)
    const [logo] = logos as [Appearance]
    expect(logo.start).toBe(badgeLanding(10))
    expect(logo.end).toBe(20)
    expect(Math.abs(logo.y + (manifest.logo.h * logo.scale) / 2 - BADGE_AT.y)).toBeLessThanOrEqual(12)
    expectInSafeZones(logo, manifest.logo)
  })

  it('a «+1» each time the rate rises', () => {
    const rate = [{ at: 0, count: 1 }, { at: 2, count: 3 }, { at: 4, count: 2 }, { at: 6, count: 5 }]
    const plus = fx(run({ rate, peakSeconds: null }), 'plus').sort((a, b) => a.start - b.start)
    expect(plus.map((a) => a.start)).toEqual([0, 2, 6])
    const anchor = rateAnchor()
    for (const a of plus) {
      expect(Math.abs(a.x - anchor.x)).toBeLessThanOrEqual(40)
      expect(a.y).toBeLessThan(anchor.y)
      expect(a.y + manifest.fx.cell.h * a.scale).toBeGreaterThan(anchor.y)
    }
  })

  it('peak jump stays inside the frame', () => {
    bulbo(run()).filter((w) => w.row === 'peak').forEach((step) => {
      expect(step.scale).toBe(SCALE)
      expectInSafeZones(step, manifest.bulbo.cell)
    })
  })

  it('at the peak the Bulbo hops toward the stamp in an arc and lands back in its column', () => {
    const windows = bulbo(run())
    const home = windows[0] as Appearance
    const steps = windows.filter((w) => w.row === 'peak')
    expect(steps.length).toBeGreaterThan(2)
    const apex = steps.reduce((high, step) => (step.y < high.y ? step : high))
    expect(apex.y).toBeLessThan(home.y)
    expect(Math.abs(apex.x - base.stampAt.x)).toBeLessThan(Math.abs(home.x - base.stampAt.x))
    expect([steps[0]?.x, steps[0]?.y]).toEqual([home.x, home.y])
    expect([steps.at(-1)?.x, steps.at(-1)?.y]).toEqual([home.x, home.y])
    /** One animation over the whole hop: every step counts its frames from the window's start. */
    steps.forEach((step) => expect(step.clock).toBe(10 - PEAK_LEAD))
    /** The peak row is lit from its cell's first row: the hop never climbs over the captions. */
    steps.forEach((step) => expect(step.y).toBeGreaterThanOrEqual(CAPTION_FLOOR))
    /** Its first lit column is the cell's 4th: leaning, it stays clear of the chat text. */
    steps.forEach((step) => expect(step.x + 3 * step.scale).toBeGreaterThanOrEqual(TEXT_RIGHT))
  })

  it('is reproducible: the same input gives the same timeline', () => {
    expect(run({ rate: hypeRate })).toEqual(run({ rate: hypeRate }))
  })
})
