/**
 * Size and frame rate of a video, read from ffmpeg's banner: bin/ ships no ffprobe. Zero frames
 * into the null muxer fails to open the encoder and a bare `ffmpeg -i` exits 1, so one frame is decoded and dropped.
 */
import type { SourceVideo } from '../core/edl/migrate.ts'
import type { CommandRunner } from './process.ts'

const VIDEO_STREAM = /^\s*Stream #\d+:\d+.*?: Video: (.+)$/m
const SIZE = /\b(\d{2,5})x(\d{2,5})\b/
const RATE = /([\d.]+) fps\b/
const TBR = /([\d.]+) tbr\b/

/** The first video stream in ffmpeg's stderr; throws when there is none it can read. */
export function parseVideoStream(stderr: string): SourceVideo {
  const stream = VIDEO_STREAM.exec(stderr)?.[1] ?? ''
  const size = SIZE.exec(stream)
  const fps = Number((RATE.exec(stream) ?? TBR.exec(stream))?.[1])
  if (!size || !(fps > 0)) throw new Error('No readable video stream in the source')
  return { width: Number(size[1]), height: Number(size[2]), fps }
}

export async function probeVideo(run: CommandRunner, ffmpeg: string, path: string): Promise<SourceVideo> {
  const { stderr } = await run(ffmpeg, ['-hide_banner', '-i', path, '-frames:v', '1', '-an', '-f', 'null', '-'])
  return parseVideoStream(stderr)
}
