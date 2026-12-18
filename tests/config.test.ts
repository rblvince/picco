import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { binaries, subtitleTools } from '../src/config.ts'

// Local binaries live in bin/, which is not in the repository: build a fake
// working folder so these tests pass the same on a fresh clone and on a set-up machine.
const tempDirs: string[] = []

function fakeCwd(binFiles: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'picco-config-'))
  tempDirs.push(dir)
  if (binFiles.length > 0) mkdirSync(join(dir, 'bin'))
  for (const file of binFiles) writeFileSync(join(dir, 'bin', file), '')
  vi.spyOn(process, 'cwd').mockReturnValue(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('binaries', () => {
  it('uses environment overrides when present', () => {
    expect(binaries({ PICCO_YTDLP: '/a/yt-dlp', PICCO_TWITCH_DOWNLOADER: '/a/tdl', PICCO_FFMPEG: '/a/ffmpeg' })).toEqual({
      ytDlp: '/a/yt-dlp',
      twitchDownloader: '/a/tdl',
      ffmpeg: '/a/ffmpeg',
    })
  })

  it('prefers the copies in bin/ and falls back to the PATH otherwise', () => {
    const bins = binaries({})

    expect(bins.ytDlp).toMatch(/(^|\/bin\/)yt-dlp$/)
    expect(bins.ffmpeg).toMatch(/(^|\/bin\/)ffmpeg$/)
    expect(bins.twitchDownloader).toMatch(/TwitchDownloaderCLI$/)
  })

  it('passes a supported browser for the yt-dlp cookies and ignores case', () => {
    expect(binaries({ PICCO_YTDLP_COOKIES_BROWSER: 'Chrome' }).ytDlpCookiesBrowser).toBe('chrome')
    expect(binaries({}).ytDlpCookiesBrowser).toBeUndefined()
    expect(binaries({ PICCO_YTDLP_COOKIES_BROWSER: '' }).ytDlpCookiesBrowser).toBeUndefined()
  })

  it('keeps the saved Twitch session under the output folder only when a browser is set', () => {
    expect(binaries({ PICCO_YTDLP_COOKIES_BROWSER: 'chrome' }).ytDlpCookieJar).toBe(resolve('output', '.twitch', 'cookies.txt'))
    expect(binaries({ PICCO_YTDLP_COOKIES_BROWSER: 'chrome', PICCO_OUTPUT: '/data/picco' }).ytDlpCookieJar).toBe('/data/picco/.twitch/cookies.txt')
    expect(binaries({}).ytDlpCookieJar).toBeUndefined()
  })

  it('refuses an unknown cookies browser at startup instead of failing every download', () => {
    expect(() => binaries({ PICCO_YTDLP_COOKIES_BROWSER: 'chrome --exec rm' })).toThrow(/PICCO_YTDLP_COOKIES_BROWSER/)
  })

  it('uses the ffmpeg in bin/ when present, since it ships libass for subtitles', () => {
    const dir = fakeCwd(['ffmpeg'])
    expect(binaries({}).ffmpeg).toBe(join(dir, 'bin', 'ffmpeg'))
  })

  it('falls back to the ffmpeg on the PATH when bin/ has none', () => {
    fakeCwd([])
    expect(binaries({}).ffmpeg).toBe('ffmpeg')
  })
})

describe('subtitleTools', () => {
  it('uses environment overrides when the model exists', () => {
    expect(subtitleTools({ PICCO_WHISPER: process.execPath, PICCO_WHISPER_MODEL: 'package.json' })).toEqual({
      whisper: process.execPath,
      model: 'package.json',
    })
  })

  it('is null when the model file is missing', () => {
    expect(subtitleTools({ PICCO_WHISPER_MODEL: '/nowhere/model.bin' })).toBeNull()
  })

  it('is null when the whisper-cli binary cannot be found, so renders do not fail after minutes of work', () => {
    expect(subtitleTools({ PICCO_WHISPER: '/nowhere/whisper-cli', PICCO_WHISPER_MODEL: 'package.json' })).toBeNull()
    expect(subtitleTools({ PICCO_WHISPER: 'no-such-whisper', PICCO_WHISPER_MODEL: 'package.json', PATH: '/nowhere' })).toBeNull()
  })

  it('finds a bare whisper-cli name on the PATH', () => {
    const node = process.execPath
    const dir = node.slice(0, node.lastIndexOf('/'))
    expect(subtitleTools({ PICCO_WHISPER: 'node', PICCO_WHISPER_MODEL: 'package.json', PATH: `/nowhere:${dir}` })?.whisper).toBe('node')
  })

  it('defaults to the local bin/whisper-cli', () => {
    const dir = fakeCwd(['whisper-cli', 'model.bin'])
    const model = join(dir, 'bin', 'model.bin')
    expect(subtitleTools({ PICCO_WHISPER_MODEL: model })?.whisper).toBe(join(dir, 'bin', 'whisper-cli'))
  })

  it('falls back to the whisper-cli on the PATH when bin/ has none', () => {
    const pathDir = fakeCwd(['whisper-cli', 'model.bin'])
    const model = join(pathDir, 'bin', 'model.bin')
    fakeCwd([])
    expect(subtitleTools({ PICCO_WHISPER_MODEL: model, PATH: join(pathDir, 'bin') })?.whisper).toBe('whisper-cli')
  })
})
