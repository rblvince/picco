import { describe, expect, it } from 'vitest'
import { formatAssTime } from '../src/core/ass.ts'
import { feedLines } from '../src/core/chat-feed.ts'
import { chatFeed, chatRate, FEED_EVERY } from '../src/core/chat-scene.ts'

const at = (seconds: number): string => formatAssTime(seconds)
const startOf = (line: string): string => line.split(',')[1] as string
const game = { x: 0, y: 653, width: 1080, height: 607 }
const window = { start: 0, end: 20, pause: null, game }

describe('chatFeed', () => {
  it('keeps the chat in order, one readable message every FEED_EVERY seconds at most', () => {
    const feed = chatFeed([
      { at: 1, text: 'ma dai' },
      { at: 1 + FEED_EVERY / 2, text: 'troppo forte' },
      { at: 1 + FEED_EVERY, text: 'che giocata' },
    ])
    expect(feed.lines.map((line) => line.text)).toEqual(['ma dai', 'che giocata'])
    expect(feed.lines[0]?.at).toBe(1)
  })

  it('never lets mentions, links or insults through', () => {
    const feed = chatFeed([
      { at: 1, text: '@luca guarda' },
      { at: 2, text: 'sei uno stronzo' },
      { at: 3, text: 'twitch.tv/qualcuno' },
      { at: 4, text: 'bellissima' },
    ])
    expect(feed.lines.map((line) => line.text)).toEqual(['bellissima'])
  })

  it('highlights the most repeated reaction, its count climbing as the chat writes it', () => {
    const feed = chatFeed([
      { at: 1, text: 'NOOO' },
      { at: 2, text: 'ciao' },
      { at: 3, text: 'nooooo' },
      { at: 5, text: 'Nooo!' },
    ])
    expect(feed.highlight?.text).toBe('NOOO')
    expect(feed.highlight?.steps).toEqual([
      { at: 1, count: 1 },
      { at: 3, count: 2 },
      { at: 5, count: 3 },
    ])
    expect(feed.lines.map((line) => line.text)).toEqual(['ciao'])
  })

  it('merges count changes that come too close to read', () => {
    const feed = chatFeed([
      { at: 1, text: 'ahah' },
      { at: 1.05, text: 'HAHAHA' },
      { at: 1.1, text: 'ahahahah' },
    ])
    expect(feed.highlight?.steps).toEqual([{ at: 1, count: 3 }])
  })

  it('keeps who wrote each line, and lets a busier panel take lines faster', () => {
    const messages = [
      { at: 1, user: 'Mario', text: 'ma dai' },
      { at: 1.3, user: 'Luca', text: 'troppo forte' },
    ]
    expect(chatFeed(messages).lines).toEqual([{ at: 1, user: 'Mario', text: 'ma dai' }])
    expect(chatFeed(messages, 0.25).lines.map((line) => line.user)).toEqual(['Mario', 'Luca'])
  })

  it('highlights nothing when no reaction repeats', () => {
    expect(chatFeed([{ at: 1, text: 'uno' }, { at: 3, text: 'due' }]).highlight).toBeNull()
  })
})

describe('feedLines', () => {
  const feed = chatFeed([
    { at: 3, text: 'ma dai' },
    { at: 4, text: 'NOOO' },
    { at: 5, text: 'che giocata' },
    { at: 6, text: 'nooo' },
    { at: 7, text: 'assurdo' },
    { at: 8, text: 'NOOOO' },
  ])

  it('brings each message in when the chat wrote it', () => {
    const lines = feedLines(feed, window)
    expect(lines.some((line) => startOf(line) === at(3) && line.endsWith('ma dai'))).toBe(true)
    expect(lines.some((line) => startOf(line) === at(7) && line.endsWith('assurdo'))).toBe(true)
  })

  it('pins the highlight with its count rising', () => {
    const lines = feedLines(feed, window)
    expect(lines.some((line) => startOf(line) === at(6) && /NOOO  \{[^}]*\}×2$/.test(line))).toBe(true)
    expect(lines.some((line) => startOf(line) === at(8) && /×3$/.test(line))).toBe(true)
  })

  it('stays out of the title seconds and the peak moment', () => {
    const lines = feedLines(feed, { ...window, start: 3.5, pause: { start: 4.5, end: 6.5 } })
    const starts = lines.map(startOf)
    expect(starts.some((s) => s < at(3.5))).toBe(false)
    expect(starts.some((s) => s > at(4.5) && s < at(6.5))).toBe(false)
    expect(lines.every((line) => line.split(',')[2] as string <= at(4.5) || startOf(line) >= at(6.5))).toBe(true)
  })

  it('never covers the game window, even when it starts high', () => {
    const high = { x: 0, y: 563, width: 1080, height: 607 }
    for (const box of [game, high]) {
      const shapes = feedLines(feed, { ...window, game: box }).filter((line) => line.includes(',DShape,'))
      const bottoms = shapes.map((line) => {
        const [, y] = /\\move\(-?\d+,-?\d+,\d+,(\d+)/.exec(line) ?? []
        const heights = [...line.matchAll(/ l -?\d+ (\d+)/g)].map((m) => Number(m[1]))
        return Number(y) + Math.max(...heights)
      })
      expect(shapes.length).toBeGreaterThan(0)
      expect(Math.max(...bottoms)).toBeLessThanOrEqual(box.y)
    }
  })

  it('draws nothing without chat', () => {
    expect(feedLines({ lines: [], highlight: null }, window)).toEqual([])
  })
})

describe('chatRate', () => {
  it('reads the messages per second over the last two seconds, one step each time it changes', () => {
    const burst = Array.from({ length: 8 }, (_, i) => ({ at: 2 + i * 0.1, text: 'x' }))
    const steps = chatRate([{ at: 0.2, text: 'a' }, ...burst], 4)

    expect(steps[0]).toEqual({ at: 0, count: 0 })
    expect(steps.find((step) => step.at === 3)?.count).toBe(4)
    expect(Math.max(...steps.map((step) => step.count))).toBe(4)
    expect(steps.every((step, i) => i === 0 || step.count !== steps[i - 1]?.count)).toBe(true)
  })

  it('is a single zero step for a silent chat', () => {
    expect(chatRate([], 3)).toEqual([{ at: 0, count: 0 }])
  })
})
