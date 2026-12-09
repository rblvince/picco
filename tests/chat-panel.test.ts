import { describe, expect, it } from 'vitest'
import { CHAT_PANEL, lineText, nameColor, panelLines } from '../src/core/chat-panel.ts'
import { SAFE_ZONES } from '../src/core/edl/safe-zones.ts'
import { FRAME_H, FRAME_W } from '../src/core/ass.ts'

const lines = [
  { at: 1, user: 'Mario', text: 'ma dai' },
  { at: 2, user: 'Luca', text: 'troppo forte' },
  { at: 3, user: 'Anna', text: 'che giocata' },
]
const input = { lines, rate: [{ at: 0, count: 0 }, { at: 1, count: 3 }, { at: 4, count: 9 }], peak: 5, duration: 10 }
const texts = (out: readonly string[]): string[] => out.map((line) => line.split(',,0,0,0,,')[1] as string)

describe('chat panel', () => {
  it("fills the band under the picture down to the frame's edge, its text clear of TikTok's bottom bar", () => {
    expect(CHAT_PANEL.y + CHAT_PANEL.height).toBe(FRAME_H)
    const many = Array.from({ length: 12 }, (_, k) => ({ at: k * 0.3, user: `u${k}`, text: 'ciao' }))
    const messages = texts(panelLines({ ...input, lines: many })).filter((t) => t.includes('ciao'))
    // Where each line rests: the end of a slide, or its fixed position.
    const ys = messages.map((t) => Number(/\\move\(\d+,\d+,\d+,(\d+)/.exec(t)?.[1] ?? /\\pos\(\d+,(\d+)/.exec(t)?.[1]))
    expect(Math.max(...ys) + 30).toBeLessThanOrEqual(FRAME_H - SAFE_ZONES.bottom)
    expect(new Set(ys).size).toBeGreaterThanOrEqual(4)
  })

  it('writes the messages large enough to read on a phone', () => {
    const sizes = texts(panelLines(input)).filter((t) => t.includes('ma dai')).map((t) => Number(/\\fs(\d+)/.exec(t)?.[1]))
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(46)
  })

  it('shows a live header with the chat speed, which climbs with the chat', () => {
    const out = texts(panelLines(input))
    expect(out.some((t) => t.endsWith('CHAT LIVE'))).toBe(true)
    expect(out.filter((t) => t.includes('MSG/S')).map((t) => t.replace(/\{[^}]*\}/g, ''))).toEqual(['3 MSG/S', '9 MSG/S'])
  })

  it('writes every message with its author, each author in one steady colour', () => {
    const out = texts(panelLines(input)).join('\n')
    for (const line of lines) expect(out).toContain(`${line.user}{\\c&HFFFFFF&}  ${line.text}`)
    expect(nameColor('Mario')).toBe(nameColor('Mario'))
    expect(new Set(['Mario', 'Luca', 'Anna', 'Gio', 'Bea'].map(nameColor)).size).toBeGreaterThan(1)
  })

  it('slides older messages up when a new one arrives', () => {
    const out = panelLines(input).filter((line) => line.includes('Mario') && line.includes('\\move('))
    expect(out.length).toBeGreaterThan(0)
  })

  it('keeps long messages clear of the like and share buttons', () => {
    const text = lineText({ at: 0, user: 'Qualcuno', text: 'x'.repeat(200) })
    const visible = text.replace(/\{[^}]*\}/g, '')
    expect(visible.endsWith('…')).toBe(true)
    expect(48 + visible.length * 38 * 0.5).toBeLessThanOrEqual(FRAME_W - SAFE_ZONES.right)
  })

  it('never lets chat text break the ASS script', () => {
    expect(lineText({ at: 0, user: 'a{b}', text: 'c\\d{\\pos(1,1)}' })).not.toMatch(/\\pos/)
  })

  it('lights up yellow around the peak only', () => {
    const glow = panelLines(input).filter((line) => line.startsWith('Dialogue: 24,'))
    expect(glow).toHaveLength(1)
    expect(glow[0]).toContain('0:00:04.50,0:00:06.50')
    expect(panelLines({ ...input, peak: null }).some((line) => line.startsWith('Dialogue: 24,'))).toBe(false)
  })

  it('draws nothing for an empty clip', () => {
    expect(panelLines({ ...input, duration: 0 })).toEqual([])
  })
})
