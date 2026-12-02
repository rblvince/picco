import { describe, expect, it } from 'vitest'
import { chatDownloadArgs, ffmpegCutArgs, formatTimestamp, proxyArgs, ytDlpSectionArgs } from '../src/infra/media.ts'

const clip = { start: 62.5, end: 100, peakAt: 80, score: 4 }

describe('formatTimestamp', () => {
  it.each([
    [0, '00:00:00.000'],
    [62.5, '00:01:02.500'],
    [3723.25, '01:02:03.250'],
  ])('formats %d as %s', (seconds, expected) => {
    expect(formatTimestamp(seconds)).toBe(expected)
  })

  it('rejects negative or non-finite values', () => {
    expect(() => formatTimestamp(-1)).toThrow()
    expect(() => formatTimestamp(Number.NaN)).toThrow()
  })
})

describe('ytDlpSectionArgs', () => {
  it('downloads only the clip section of the VOD', () => {
    const args = ytDlpSectionArgs('2001234567', clip, '/out/clip-1.mp4')

    expect(args).toContain('--download-sections')
    expect(args[args.indexOf('--download-sections') + 1]).toBe('*00:01:02.500-00:01:40.000')
    expect(args).toContain('--force-keyframes-at-cuts')
    expect(args.at(-1)).toBe('https://www.twitch.tv/videos/2001234567')
    expect(args[args.indexOf('-o') + 1]).toBe('/out/clip-1.mp4')
  })

  it('ends option parsing before the URL', () => {
    const args = ytDlpSectionArgs('2001234567', clip, '/out/clip-1.mp4')

    expect(args.at(-2)).toBe('--')
  })

  it('reads the Twitch session from the given browser, for subscriber-only VODs', () => {
    const args = ytDlpSectionArgs('2001234567', clip, '/out/clip-1.mp4', { cookiesBrowser: 'chrome' })

    expect(args[args.indexOf('--cookies-from-browser') + 1]).toBe('chrome')
    expect(args.indexOf('--cookies-from-browser')).toBeLessThan(args.indexOf('--'))
  })

  it('reads and writes the saved cookie file before the URL', () => {
    const args = ytDlpSectionArgs('2001234567', clip, '/out/clip-1.mp4', { cookieJar: '/out/.twitch/cookies.txt' })
    expect(args[args.indexOf('--cookies') + 1]).toBe('/out/.twitch/cookies.txt')
    expect(args.indexOf('--cookies')).toBeLessThan(args.indexOf('--'))
    expect(args).not.toContain('--cookies-from-browser')
  })

  it('sends no cookies unless a browser is configured', () => {
    expect(ytDlpSectionArgs('2001234567', clip, '/out/clip-1.mp4')).not.toContain('--cookies-from-browser')
  })
})

describe('ffmpegCutArgs', () => {
  it('re-encodes the exact clip range from a local file', () => {
    const args = ffmpegCutArgs('/in/vod.mp4', clip, '/out/clip-1.mp4')

    expect(args.slice(0, 6)).toEqual(['-hide_banner', '-y', '-ss', '62.500', '-i', '/in/vod.mp4'])
    expect(args[args.indexOf('-t') + 1]).toBe('37.500')
    expect(args).toContain('libx264')
    expect(args.at(-1)).toBe('/out/clip-1.mp4')
  })
})

describe('chatDownloadArgs', () => {
  it('asks TwitchDownloaderCLI for a JSON chat export', () => {
    expect(chatDownloadArgs('2001234567', '/out/chat.json')).toEqual([
      'chatdownload',
      '--id',
      '2001234567',
      '--output',
      '/out/chat.json',
      '--collision',
      'Overwrite',
    ])
  })
})

describe('proxyArgs', () => {
  it('encodes a 540p baseline proxy with a keyframe every 15 frames, AAC 96k and faststart', () => {
    const args = proxyArgs('/runs/r/clip-01.source.mp4', '/runs/r/clip-01.proxy.tmp.mp4')

    expect(args.slice(0, 4)).toEqual(['-hide_banner', '-y', '-i', '/runs/r/clip-01.source.mp4'])
    expect(args[args.indexOf('-vf') + 1]).toBe('scale=-2:540')
    expect(args[args.indexOf('-profile:v') + 1]).toBe('baseline')
    expect(args[args.indexOf('-g') + 1]).toBe('15')
    expect(args[args.indexOf('-b:a') + 1]).toBe('96k')
    expect(args[args.indexOf('-movflags') + 1]).toBe('+faststart')
    expect(args.at(-1)).toBe('/runs/r/clip-01.proxy.tmp.mp4')
  })
})
