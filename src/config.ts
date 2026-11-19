import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Binaries } from './pipeline.ts'

/** External tool paths, overridable through the environment. */
export function binaries(env: NodeJS.ProcessEnv = process.env): Binaries {
  const localTdl = resolve('bin', 'TwitchDownloaderCLI')
  return {
    ytDlp: env.PICCO_YTDLP ?? 'yt-dlp',
    twitchDownloader: env.PICCO_TWITCH_DOWNLOADER ?? (existsSync(localTdl) ? localTdl : 'TwitchDownloaderCLI'),
    ffmpeg: env.PICCO_FFMPEG ?? 'ffmpeg',
  }
}
