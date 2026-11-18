#!/usr/bin/env -S npx tsx
import { existsSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { formatTimestamp } from './infra/media.ts'
import { runCommand } from './infra/process.ts'
import { parseVodId } from './infra/twitch.ts'
import { parseLayout } from './infra/vertical.ts'
import { runPipeline, type Binaries, type PipelineResult } from './pipeline.ts'

const USAGE = `Picco — finds viral moments in Twitch VODs from chat peaks and cuts them into clips.

Usage:
  npm run picco -- <twitch-vod-url|id> [options]
  npm run picco -- --chat <chat.json> --video <vod.mp4> [options]

Options:
  --chat <file>      Use an existing TwitchDownloaderCLI chat export instead of downloading it
  --video <file>     Cut from a local video file with ffmpeg instead of downloading sections
  --top <n>          Maximum number of clips (default 5)
  --out <dir>        Output folder (default output/<vod-id or chat file name>)
  --layout <kind>    9:16 vertical layout: blur (default), crop, facecam or none (keep 16:9)
  --facecam <x,y,w,h> Facecam region as frame fractions, e.g. 0.7,0.05,0.25,0.3 (implies facecam)
  --analyze-only     Detect peaks and write analysis.json without cutting clips
  -h, --help         Show this help

Environment:
  PICCO_YTDLP, PICCO_TWITCH_DOWNLOADER, PICCO_FFMPEG override binary paths.
`

const DEFAULT_TOP = 5
const write = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

function binaries(): Binaries {
  const localTdl = resolve('bin', 'TwitchDownloaderCLI')
  return {
    ytDlp: process.env.PICCO_YTDLP ?? 'yt-dlp',
    twitchDownloader: process.env.PICCO_TWITCH_DOWNLOADER ?? (existsSync(localTdl) ? localTdl : 'TwitchDownloaderCLI'),
    ffmpeg: process.env.PICCO_FFMPEG ?? 'ffmpeg',
  }
}

function parseTop(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_TOP
  const top = Number(raw)
  if (!Number.isInteger(top) || top < 1 || top > 50) throw new Error(`--top must be an integer between 1 and 50`)
  return top
}

function printSummary(result: PipelineResult): void {
  write('')
  write(`Streamer: ${result.streamer ?? 'unknown'} · VOD length ${formatTimestamp(result.durationSeconds)}`)
  if (result.clips.length === 0) {
    write('No chat peaks strong enough for a clip. Try a longer or busier VOD.')
    return
  }
  for (const clip of result.clips) {
    const range = `${formatTimestamp(clip.start)} → ${formatTimestamp(clip.end)}`
    write(`#${clip.rank}  ${range}  score ${clip.score}${clip.file ? `  ${clip.file}` : ''}`)
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      chat: { type: 'string' },
      video: { type: 'string' },
      top: { type: 'string' },
      out: { type: 'string' },
      layout: { type: 'string' },
      facecam: { type: 'string' },
      'analyze-only': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })

  if (values.help || (positionals.length === 0 && !values.chat)) {
    write(USAGE)
    return
  }

  const vodId = positionals[0] ? parseVodId(positionals[0]) : undefined
  const chatFile = values.chat ? resolve(values.chat) : undefined
  const videoFile = values.video ? resolve(values.video) : undefined
  const layout = parseLayout(values.layout, values.facecam)
  const runName = vodId ?? basename(chatFile ?? 'run', extname(chatFile ?? ''))

  const result = await runPipeline(
    {
      ...(vodId && { vodId }),
      ...(chatFile && { chatFile }),
      ...(videoFile && { videoFile }),
      outDir: resolve(values.out ?? join('output', runName)),
      maxClips: parseTop(values.top),
      cut: !values['analyze-only'],
      bins: binaries(),
      layout,
    },
    { run: runCommand, log: write },
  )
  printSummary(result)
}

main().catch((error: unknown) => {
  process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
