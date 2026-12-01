import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandResult } from '../src/infra/process.ts'
import { runPipeline, type PipelineConfig } from '../src/pipeline.ts'
import { toChatExport } from './fixtures.ts'

interface Call {
  readonly cmd: string
  readonly args: readonly string[]
}

const bins = { ytDlp: 'yt-dlp', twitchDownloader: 'TwitchDownloaderCLI', ffmpeg: 'ffmpeg' }

describe('runPipeline', () => {
  let dir: string
  let calls: Call[]
  const logs: string[] = []

  const fakeRun = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, { cmd, args }]
    if (cmd === bins.twitchDownloader) {
      const output = args[args.indexOf('--output') + 1]!
      await writeFile(output, JSON.stringify(toChatExport(2400)))
    }
    return { stdout: '', stderr: '' }
  }
  const deps = { run: fakeRun, log: (line: string) => logs.push(line) }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-'))
    calls = []
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('downloads chat, detects peaks and cuts only the clip sections from a Twitch VOD', async () => {
    const config: PipelineConfig = { vodId: '2001234567', outDir: dir, maxClips: 5, cut: true, bins }

    const result = await runPipeline(config, deps)

    expect(calls[0]?.cmd).toBe('TwitchDownloaderCLI')
    const cuts = calls.filter((c) => c.cmd === 'yt-dlp')
    expect(cuts).toHaveLength(2)
    expect(cuts.every((c) => c.args.includes('--download-sections'))).toBe(true)
    expect(result.clips).toHaveLength(2)
    expect(result.clips[0]?.file).toMatch(/clip-01\.mp4$/)

    const saved = JSON.parse(await readFile(join(dir, 'analysis.json'), 'utf8'))
    expect(saved.streamer).toBe('TestStreamer')
    expect(saved.clips).toHaveLength(2)
    expect(saved.buckets.length).toBeGreaterThan(0)
  })

  it('passes the configured cookies browser to yt-dlp', async () => {
    const config: PipelineConfig = { vodId: '2001234567', outDir: dir, maxClips: 1, cut: true, bins: { ...bins, ytDlpCookiesBrowser: 'firefox' } }

    await runPipeline(config, deps)

    const cut = calls.find((c) => c.cmd === 'yt-dlp')
    expect(cut?.args[cut.args.indexOf('--cookies-from-browser') + 1]).toBe('firefox')
  })

  it('explains a subscriber-only VOD instead of showing the raw yt-dlp error', async () => {
    const subOnly = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
      if (cmd === bins.ytDlp) {
        throw new Error('yt-dlp failed with exit code 1: ERROR: [twitch:vod] 2001234567: You must be logged into an account that has access to this subscriber-only content.')
      }
      return fakeRun(cmd, args)
    }
    const config: PipelineConfig = { vodId: '2001234567', outDir: dir, maxClips: 1, cut: true, bins }

    await expect(runPipeline(config, { ...deps, run: subOnly })).rejects.toThrow(/riservato agli abbonati.*PICCO_YTDLP_COOKIES_BROWSER/)
  })

  it('cuts from a local video with ffmpeg when given local files', async () => {
    const chatFile = join(dir, 'my-chat.json')
    await writeFile(chatFile, JSON.stringify(toChatExport(2400)))
    const config: PipelineConfig = {
      chatFile,
      videoFile: '/videos/vod.mp4',
      outDir: dir,
      maxClips: 1,
      cut: true,
      bins,
    }

    const result = await runPipeline(config, deps)

    expect(calls.map((c) => c.cmd)).toEqual(['ffmpeg'])
    expect(calls[0]?.args).toContain('/videos/vod.mp4')
    expect(result.clips).toHaveLength(1)
  })

  it('only analyses when cutting is disabled', async () => {
    const chatFile = join(dir, 'my-chat.json')
    await writeFile(chatFile, JSON.stringify(toChatExport(2400)))

    const result = await runPipeline({ chatFile, outDir: dir, maxClips: 5, cut: false, bins }, deps)

    expect(calls).toEqual([])
    expect(result.clips.every((c) => c.file === null)).toBe(true)
  })

  it('requires a chat source', async () => {
    await expect(runPipeline({ outDir: dir, maxClips: 5, cut: false, bins }, deps)).rejects.toThrow(/chat/)
  })

  it('requires a video source when cutting from a local chat file', async () => {
    const chatFile = join(dir, 'my-chat.json')
    await writeFile(chatFile, JSON.stringify(toChatExport(2400)))

    await expect(runPipeline({ chatFile, outDir: dir, maxClips: 5, cut: true, bins }, deps)).rejects.toThrow(
      /video/,
    )
  })

  describe('vertical layout', () => {
    it('keeps the horizontal source and renders the final 9:16 clip from it', async () => {
      const chatFile = join(dir, 'my-chat.json')
      await writeFile(chatFile, JSON.stringify(toChatExport(2400)))

      const result = await runPipeline(
        { chatFile, videoFile: '/videos/vod.mp4', outDir: dir, maxClips: 1, cut: true, bins, layout: { kind: 'blur' } },
        deps,
      )

      const [cut, render] = calls
      expect(calls).toHaveLength(2)
      expect(cut?.args.at(-1)).toMatch(/clip-01\.source\.mp4$/)
      expect(render?.args).toContain('-filter_complex')
      expect(render?.args[render.args.indexOf('-i') + 1]).toMatch(/clip-01\.source\.mp4$/)
      expect(render?.args.at(-1)).toMatch(/clip-01\.mp4$/)
      expect(result.clips[0]?.file).toMatch(/clip-01\.mp4$/)
      expect(result.clips[0]?.sourceFile).toMatch(/clip-01\.source\.mp4$/)
    })

    it('renders vertical clips from Twitch sections too', async () => {
      await runPipeline(
        { vodId: '2001234567', outDir: dir, maxClips: 5, cut: true, bins, layout: { kind: 'crop' } },
        deps,
      )

      expect(calls.map((c) => c.cmd)).toEqual(['TwitchDownloaderCLI', 'yt-dlp', 'ffmpeg', 'yt-dlp', 'ffmpeg'])
    })

    it('records the layout in analysis.json', async () => {
      const chatFile = join(dir, 'my-chat.json')
      await writeFile(chatFile, JSON.stringify(toChatExport(2400)))

      await runPipeline(
        { chatFile, videoFile: '/v.mp4', outDir: dir, maxClips: 1, cut: true, bins, layout: { kind: 'blur' } },
        deps,
      )

      const saved = JSON.parse(await readFile(join(dir, 'analysis.json'), 'utf8'))
      expect(saved.layout).toEqual({ kind: 'blur' })
    })
  })
})
