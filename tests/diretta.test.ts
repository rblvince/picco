import { SAFE_ZONES } from '../src/core/edl/safe-zones.ts'
import { describe, expect, it } from 'vitest'
import { formatAssTime } from '../src/core/ass.ts'
import {
  bugLines,
  cardLines,
  formatClock,
  gameFrameLines,
  meterLines,
  peakLines,
  titleLines,
} from '../src/core/diretta.ts'

const at = (seconds: number): string => formatAssTime(seconds)
const startsAt = (lines: readonly string[], seconds: number): string[] => lines.filter((line) => line.split(',')[1] === at(seconds))

describe('formatClock', () => {
  it('reads like a stream clock', () => {
    expect(formatClock(5)).toBe('0:00:05')
    expect(formatClock(3 * 3600 + 7 * 60 + 9.8)).toBe('3:07:09')
  })
})

describe('bugLines', () => {
  it('draws the plate, the PICCO mark, the live tab and the ticking stream clock', () => {
    const lines = bugLines(3, 3600)
    expect(lines.some((line) => line.endsWith('PICCO'))).toBe(true)
    expect(lines.filter((line) => line.includes('LIVE'))).toHaveLength(3)
    expect(lines.some((line) => line.includes('1:00:02'))).toBe(true)
  })

  it('shows LIVE without a clock when the stream time is unknown', () => {
    const live = bugLines(3, null).filter((line) => line.includes('LIVE'))
    expect(live).toHaveLength(1)
    expect(live[0]).toMatch(/LIVE$/)
  })
})

describe('meterLines', () => {
  const heat = [
    { at: 0, level: 0.25, rate: 4 },
    { at: 2, level: 1, rate: 30 },
  ]

  it('lights the segments with the heat and counts messages per second', () => {
    const lines = meterLines(heat, 4, null)
    expect(lines.some((line) => line.endsWith('CHAT'))).toBe(true)
    expect(lines.some((line) => line.includes('4 MSG/S'))).toBe(true)
    expect(lines.some((line) => line.includes('30 MSG/S'))).toBe(true)
  })

  it('turns the counter into the burst total at the peak', () => {
    const lines = meterLines(heat, 4, 2)
    expect(lines.some((line) => /\+60 MSG IN 2 S/.test(line))).toBe(true)
    expect(lines.some((line) => line.includes('30 MSG/S'))).toBe(false)
  })

  it('draws nothing without chat', () => {
    expect(meterLines([], 4, null)).toEqual([])
  })
})

describe('titleLines', () => {
  it('opens on the first frame with the kicker and the hook, then wipes away', () => {
    const lines = titleLines('NON CI CREDE NESSUNO', undefined, 10, false)
    expect(startsAt(lines, 0).some((line) => line.endsWith('DALLA LIVE'))).toBe(true)
    expect(startsAt(lines, 0).some((line) => line.endsWith('NON CI CREDE NESSUNO'))).toBe(true)
    expect(lines.every((line) => line.includes('\\t('))).toBe(true)
  })

  it('comes back over the last 0.35 s when the clip loops', () => {
    expect(startsAt(titleLines('CIAO', undefined, 10, true), 9.65).length).toBeGreaterThan(0)
    expect(startsAt(titleLines('CIAO', undefined, 10, false), 9.65)).toHaveLength(0)
  })

  it('centres on the slot the editor chose', () => {
    const lines = titleLines('CIAO', { x: 540, y: 1200, style: 'hook' }, 10, false)
    expect(lines.some((line) => /\\pos\(\d+,1[12]\d\d\)/.test(line))).toBe(true)
  })

  it('never climbs over the bug and the meter, whatever the slot', () => {
    const lines = titleLines('CIAO', { x: 540, y: 100, style: 'hook' }, 10, false)
    const ys = lines.flatMap((line) => [...line.matchAll(/\\pos\(\d+,(\d+)/g)].map((m) => Number(m[1])))
    expect(Math.min(...ys.filter((y) => y > 0))).toBeGreaterThanOrEqual(380)
  })

  it('never lets override tags through the hook', () => {
    const lines = titleLines('A{\\pos(0,0)}B', undefined, 10, false)
    expect(lines.some((line) => line.includes('{\\pos(0,0)}B'))).toBe(false)
  })
})

describe('peakLines', () => {
  const stage = { x: 540, y: 520 }
  const reaction = { text: 'clamoroso', count: 34 }
  const textOf = (line: string): string => line.split(',,0,0,0,,')[1]?.replace(/\{[^}]*\}/g, '') ?? ''

  it('slams IL PICCO in at the centre of the picture on the peak, tilted, from big to its size', () => {
    const stamp = peakLines(5, 12, stage, reaction).find((line) => textOf(line) === 'IL PICCO' && line.split(',')[1] === at(5))
    expect(stamp).toBeDefined()
    expect(stamp).toContain('\\move(540,520,')
    expect(stamp).toMatch(/\\frz-?\d/)
    expect(stamp).toMatch(/\\fscx1[4-9]\d.*\\t\(0,\d+,\\fscx100/)
  })

  it('pins the reaction the chat repeated most under the stamp, with its count', () => {
    const word = peakLines(5, 12, stage, reaction).find((line) => textOf(line).includes('CLAMOROSO'))
    expect(textOf(word as string)).toBe('«CLAMOROSO» ×34')
    expect(peakLines(5, 12, stage, null).some((line) => line.includes('×'))).toBe(false)
  })

  it('leaves the badge to the pixel logo when asked, keeping the stamp and the reaction', () => {
    const landed = at(5 + 1.42)
    const startOf = (line: string): string | undefined => line.split(',')[1]
    const without = peakLines(5, 12, stage, reaction, { badge: false })
    expect(without.some((line) => startOf(line) === landed)).toBe(false)
    expect(without.some((line) => textOf(line) === 'IL PICCO')).toBe(true)
    expect(without.some((line) => textOf(line).includes('CLAMOROSO'))).toBe(true)
    expect(peakLines(5, 12, stage, reaction, { badge: true })).toEqual(peakLines(5, 12, stage, reaction))
    expect(peakLines(5, 12, stage, reaction).some((line) => startOf(line) === landed)).toBe(true)
  })

  it('then shrinks into a badge that stays, with a pulsing dot, clear of the TikTok bar', () => {
    const lines = peakLines(5, 12, stage, null)
    const badge = lines.filter((line) => line.split(',')[2] === at(12))
    expect(badge.some((line) => textOf(line) === 'IL PICCO')).toBe(true)
    const [, x, y] = /\\pos\((\d+),(\d+)\)/.exec(badge.find((line) => textOf(line) === 'IL PICCO') as string) ?? []
    expect(Number(x)).toBeLessThanOrEqual(1080 - SAFE_ZONES.right)
    expect(Number(y)).toBeGreaterThanOrEqual(SAFE_ZONES.top)
    expect(badge.some((line) => (line.match(/\\t\(/g) ?? []).length > 2)).toBe(true)
  })

  it('never flashes the frame white or names a «momento»', () => {
    const lines = peakLines(5, 12, stage, reaction)
    expect(lines.some((line) => line.includes('MOMENTO'))).toBe(false)
    expect(lines.every((line) => !/\\p1}m 0 0 l 1080 0 l 1080 1920/.test(line))).toBe(true)
  })

  it('ends with the clip when the peak comes late', () => {
    const lines = peakLines(11.5, 12, stage, reaction)
    expect(lines.every((line) => (line.split(',')[2] ?? '') <= at(12))).toBe(true)
  })
})

describe('gameFrameLines', () => {
  it('marks the game window with corner ticks for the whole clip', () => {
    const lines = gameFrameLines({ x: 0, y: 653, width: 1080, height: 607 }, 8)
    expect(lines.length).toBeGreaterThanOrEqual(3)
    expect(lines.every((line) => line.includes(`,${at(8)},`))).toBe(true)
  })
})

describe('cardLines', () => {
  it('slides the chat in one card at a time after the peak, three on screen at most', () => {
    const cards = ['A', 'B', 'C', 'D'].map((text) => ({ text, count: 2 }))
    const lines = cardLines(cards, 3, 10)
    expect(startsAt(lines, 3.45).some((line) => line.includes('A'))).toBe(true)
    expect(startsAt(lines, 4.29).some((line) => line.includes('D'))).toBe(true)
    expect(startsAt(lines, 4.29).filter((line) => /×2$/.test(line))).toHaveLength(3)
  })

  it('stacks fewer cards when the game window starts high, so they never cover it', () => {
    const cards = ['A', 'B', 'C'].map((text) => ({ text, count: 2 }))
    const lines = cardLines(cards, 3, 10, { x: 0, y: 563, width: 1080, height: 607 })
    expect(startsAt(lines, 4.01).filter((line) => /×2$/.test(line))).toHaveLength(2)
  })

  it('shows nothing past the end of the clip', () => {
    expect(cardLines([{ text: 'A', count: 1 }], 9.8, 10)).toEqual([])
  })
})
