import { describe, expect, it } from 'vitest'
import { binaries } from '../src/config.ts'

describe('binaries', () => {
  it('uses environment overrides when present', () => {
    expect(binaries({ PICCO_YTDLP: '/a/yt-dlp', PICCO_TWITCH_DOWNLOADER: '/a/tdl', PICCO_FFMPEG: '/a/ffmpeg' })).toEqual({
      ytDlp: '/a/yt-dlp',
      twitchDownloader: '/a/tdl',
      ffmpeg: '/a/ffmpeg',
    })
  })

  it('falls back to binaries on the PATH', () => {
    const bins = binaries({})

    expect(bins.ytDlp).toBe('yt-dlp')
    expect(bins.ffmpeg).toBe('ffmpeg')
    expect(bins.twitchDownloader).toMatch(/TwitchDownloaderCLI$/)
  })
})
