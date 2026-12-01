import { describe, expect, it, vi } from 'vitest'
import { parseVideoStream, probeVideo } from '../src/infra/probe.ts'

const TWITCH = [
  "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip-01.source.mp4':",
  '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 6012 kb/s, 59.94 fps, 59.94 tbr, 60k tbn (default)',
  '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 160 kb/s (default)',
].join('\n')

describe('parseVideoStream', () => {
  it('reads the size and frame rate of the first video stream', () => {
    expect(parseVideoStream(TWITCH)).toEqual({ width: 1920, height: 1080, fps: 59.94 })
  })

  it('falls back to tbr when the stream has no fps figure', () => {
    const line = '  Stream #0:0: Video: vp9, yuv420p(tv), 1280x720, 30 tbr, 1k tbn'
    expect(parseVideoStream(line)).toEqual({ width: 1280, height: 720, fps: 30 })
  })

  it('ignores a stream line smuggled into a metadata value', () => {
    const spoofed = `    title           : x Stream #0:0: Video: h264, 99x99, 1 fps\n${TWITCH}`
    expect(parseVideoStream(spoofed)).toEqual({ width: 1920, height: 1080, fps: 59.94 })
  })

  it('refuses output without a readable video stream', () => {
    expect(() => parseVideoStream('  Stream #0:0: Audio: aac, 48000 Hz')).toThrow(/video stream/)
  })
})

describe('probeVideo', () => {
  it('asks ffmpeg to decode a single frame and reads its stderr', async () => {
    const run = vi.fn(async () => ({ stdout: '', stderr: TWITCH }))

    await expect(probeVideo(run, 'bin/ffmpeg', '/out/run1/clip-01.source.mp4')).resolves.toEqual({ width: 1920, height: 1080, fps: 59.94 })
    expect(run).toHaveBeenCalledWith('bin/ffmpeg', ['-hide_banner', '-i', '/out/run1/clip-01.source.mp4', '-frames:v', '1', '-an', '-f', 'null', '-'])
  })
})
