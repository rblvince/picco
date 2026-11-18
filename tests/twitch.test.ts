import { describe, expect, it } from 'vitest'
import { parseVodId, vodUrl } from '../src/infra/twitch.ts'

describe('parseVodId', () => {
  it.each([
    ['2001234567', '2001234567'],
    ['https://www.twitch.tv/videos/2001234567', '2001234567'],
    ['https://twitch.tv/videos/2001234567?t=1h2m3s', '2001234567'],
    ['https://m.twitch.tv/videos/2001234567', '2001234567'],
    ['  2001234567  ', '2001234567'],
  ])('accepts %s', (input, expected) => {
    expect(parseVodId(input)).toBe(expected)
  })

  it.each([
    'https://evil.example.com/videos/2001234567',
    'https://www.twitch.tv/somestreamer',
    'http://www.twitch.tv/videos/2001234567',
    '2001234567; rm -rf /',
    '--exec=whoami',
    '',
    'abc',
  ])('rejects %s', (input) => {
    expect(() => parseVodId(input)).toThrow(/Twitch VOD/)
  })
})

describe('vodUrl', () => {
  it('builds the canonical URL from a validated id', () => {
    expect(vodUrl('2001234567')).toBe('https://www.twitch.tv/videos/2001234567')
  })
})
