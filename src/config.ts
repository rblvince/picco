import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import type { Binaries } from './pipeline.ts'
import type { SubtitleTools } from './infra/whisper.ts'

const DEFAULT_WHISPER_MODEL = resolve('models', 'ggml-large-v3-turbo-q5_0.bin')

/** Browsers yt-dlp can read a Twitch session from (yt-dlp --cookies-from-browser). */
const COOKIE_BROWSERS: ReadonlySet<string> = new Set(['brave', 'chrome', 'chromium', 'edge', 'firefox', 'opera', 'safari', 'vivaldi', 'whale'])

/** Optional browser for subscriber-only VODs; an unknown name fails at startup, not at every download. */
function cookiesBrowser(env: NodeJS.ProcessEnv): string | undefined {
  const browser = env.PICCO_YTDLP_COOKIES_BROWSER?.trim().toLowerCase()
  if (!browser) return undefined
  if (!COOKIE_BROWSERS.has(browser)) {
    throw new Error(`PICCO_YTDLP_COOKIES_BROWSER must be one of: ${[...COOKIE_BROWSERS].join(', ')}`)
  }
  return browser
}

/** External tool paths, overridable through the environment. */
export function binaries(env: NodeJS.ProcessEnv = process.env): Binaries {
  const localYtDlp = resolve('bin', 'yt-dlp') // standalone build: does not depend on the system Python
  const localTdl = resolve('bin', 'TwitchDownloaderCLI')
  const localFfmpeg = resolve('bin', 'ffmpeg') // static build with libass, needed to burn in subtitles
  return {
    ytDlp: env.PICCO_YTDLP ?? (existsSync(localYtDlp) ? localYtDlp : 'yt-dlp'),
    twitchDownloader: env.PICCO_TWITCH_DOWNLOADER ?? (existsSync(localTdl) ? localTdl : 'TwitchDownloaderCLI'),
    ffmpeg: env.PICCO_FFMPEG ?? (existsSync(localFfmpeg) ? localFfmpeg : 'ffmpeg'),
    ...withCookies(cookiesBrowser(env), env),
  }
}

/** With a browser set, its Twitch session is saved once under the output folder (see infra/cookie-jar.ts). */
const withCookies = (browser: string | undefined, env: NodeJS.ProcessEnv) =>
  browser ? { ytDlpCookiesBrowser: browser, ytDlpCookieJar: resolve(env.PICCO_OUTPUT ?? 'output', '.twitch', 'cookies.txt') } : {}

/** A path with a slash must exist as given; a bare name must be found in one of the PATH folders. */
function commandExists(command: string, env: NodeJS.ProcessEnv): boolean {
  if (command.includes('/')) return existsSync(command)
  return (env.PATH ?? '').split(delimiter).some((dir) => dir !== '' && existsSync(join(dir, command)))
}

/** whisper.cpp for captions; null when the model or the binary is missing, so the feature reports itself unavailable. */
export function subtitleTools(env: NodeJS.ProcessEnv = process.env): SubtitleTools | null {
  const model = env.PICCO_WHISPER_MODEL ?? DEFAULT_WHISPER_MODEL
  if (!existsSync(model)) return null
  const localWhisper = resolve('bin', 'whisper-cli')
  const whisper = env.PICCO_WHISPER ?? (existsSync(localWhisper) ? localWhisper : 'whisper-cli')
  return commandExists(whisper, env) ? { whisper, model } : null
}
