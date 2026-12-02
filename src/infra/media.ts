import type { Clip } from '../core/types.ts'
import { vodUrl } from './twitch.ts'

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

/** Formats seconds as HH:MM:SS.mmm for yt-dlp section ranges. */
export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`Invalid timestamp: ${seconds}`)
  }
  const totalMs = Math.round(seconds * 1000)
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000)
  const secs = Math.floor((totalMs % 60_000) / 1000)
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}.${pad(totalMs % 1000, 3)}`
}

export interface YtDlpOptions {
  /** Browser holding a Twitch session, needed for subscriber-only VODs. */
  readonly cookiesBrowser?: string
  /** Netscape cookie file: read from it, and written back to it (also after reading the browser). */
  readonly cookieJar?: string
}

/** yt-dlp args that download only the clip range, so a multi-hour VOD is never fetched whole. */
export function ytDlpSectionArgs(vodId: string, clip: Clip, outputPath: string, options: YtDlpOptions = {}): string[] {
  const cookies = [
    ...(options.cookiesBrowser ? ['--cookies-from-browser', options.cookiesBrowser] : []),
    ...(options.cookieJar ? ['--cookies', options.cookieJar] : []),
  ]
  return [
    ...cookies,
    '--no-playlist',
    '--no-progress',
    '-f',
    'best[height<=1080]/best',
    '--download-sections',
    `*${formatTimestamp(clip.start)}-${formatTimestamp(clip.end)}`,
    '--force-keyframes-at-cuts',
    '--merge-output-format',
    'mp4',
    '-o',
    outputPath,
    '--',
    vodUrl(vodId),
  ]
}

/** ffmpeg args that cut a frame-accurate clip out of a local VOD file. */
export function ffmpegCutArgs(inputPath: string, clip: Clip, outputPath: string): string[] {
  return [
    '-hide_banner',
    '-y',
    '-ss',
    clip.start.toFixed(3),
    '-i',
    inputPath,
    '-t',
    (clip.end - clip.start).toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    outputPath,
  ]
}

export function chatDownloadArgs(vodId: string, outputPath: string): string[] {
  return ['chatdownload', '--id', vodId, '--output', outputPath, '--collision', 'Overwrite']
}

/** Proxy height and GOP (spec §6.1): small enough to scrub on a laptop, a keyframe every half second at 30 fps. */
const PROXY_HEIGHT = 540
const PROXY_GOP = 15

/** A light H.264 copy of the horizontal source that the editor plays and scrubs on its canvas. */
export function proxyArgs(inputPath: string, outputPath: string): string[] {
  return [
    '-hide_banner', '-y', '-i', inputPath,
    '-vf', `scale=-2:${PROXY_HEIGHT}`,
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-crf', '26',
    '-g', String(PROXY_GOP), '-keyint_min', String(PROXY_GOP), '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    '-movflags', '+faststart',
    outputPath,
  ]
}
