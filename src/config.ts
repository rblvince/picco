import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import type { Binaries } from './pipeline.ts'
import type { SubtitleTools } from './infra/whisper.ts'

const DEFAULT_WHISPER_MODEL = resolve('models', 'ggml-large-v3-turbo-q5_0.bin')

/** External tool paths, overridable through the environment. */
export function binaries(env: NodeJS.ProcessEnv = process.env): Binaries {
  const localTdl = resolve('bin', 'TwitchDownloaderCLI')
  const localFfmpeg = resolve('bin', 'ffmpeg') // static build with libass, needed to burn in subtitles
  return {
    ytDlp: env.PICCO_YTDLP ?? 'yt-dlp',
    twitchDownloader: env.PICCO_TWITCH_DOWNLOADER ?? (existsSync(localTdl) ? localTdl : 'TwitchDownloaderCLI'),
    ffmpeg: env.PICCO_FFMPEG ?? (existsSync(localFfmpeg) ? localFfmpeg : 'ffmpeg'),
  }
}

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
