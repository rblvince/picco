import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { analyzeChat, type Analysis } from './core/analyze.ts'
import { parseTwitchDownloaderChat } from './core/chat-parse.ts'
import type { ChatLog, Clip } from './core/types.ts'
import { chatDownloadArgs, ffmpegCutArgs, formatTimestamp, ytDlpSectionArgs } from './infra/media.ts'
import type { CommandRunner } from './infra/process.ts'
import { parseVodId } from './infra/twitch.ts'

export interface Binaries {
  readonly ytDlp: string
  readonly twitchDownloader: string
  readonly ffmpeg: string
}

export interface PipelineConfig {
  /** Twitch VOD id: used to download the chat and/or the clip sections. */
  readonly vodId?: string
  /** Existing TwitchDownloader chat export; skips the chat download. */
  readonly chatFile?: string
  /** Local VOD file; clips are cut with ffmpeg instead of downloaded. */
  readonly videoFile?: string
  readonly outDir: string
  readonly maxClips: number
  readonly cut: boolean
  readonly bins: Binaries
}

export interface PipelineDeps {
  readonly run: CommandRunner
  readonly log: (line: string) => void
}

export interface ClipResult extends Clip {
  readonly rank: number
  readonly file: string | null
}

export interface PipelineResult {
  readonly streamer: string | null
  readonly durationSeconds: number
  readonly analysis: Analysis
  readonly clips: readonly ClipResult[]
}

function validate(config: PipelineConfig): void {
  if (!config.chatFile && !config.vodId) {
    throw new Error('A chat source is required: pass a Twitch VOD or a chat export file')
  }
  if (config.cut && !config.videoFile && !config.vodId) {
    throw new Error('Cutting needs a video source: pass a Twitch VOD or a local video file')
  }
  if (!(config.maxClips >= 1)) {
    throw new Error(`maxClips must be at least 1, got ${config.maxClips}`)
  }
}

async function loadChat(config: PipelineConfig, deps: PipelineDeps): Promise<ChatLog> {
  const chatPath = config.chatFile ?? join(config.outDir, 'chat.json')
  if (!config.chatFile) {
    const vodId = parseVodId(config.vodId ?? '')
    deps.log(`Downloading chat for VOD ${vodId}…`)
    await deps.run(config.bins.twitchDownloader, chatDownloadArgs(vodId, chatPath))
  }
  const raw: unknown = JSON.parse(await readFile(chatPath, 'utf8'))
  return parseTwitchDownloaderChat(raw)
}

async function cutClip(config: PipelineConfig, deps: PipelineDeps, clip: Clip, file: string): Promise<void> {
  if (config.videoFile) {
    await deps.run(config.bins.ffmpeg, ffmpegCutArgs(config.videoFile, clip, file))
    return
  }
  await deps.run(config.bins.ytDlp, ytDlpSectionArgs(parseVodId(config.vodId ?? ''), clip, file))
}

async function cutAll(config: PipelineConfig, deps: PipelineDeps, clips: readonly Clip[]): Promise<ClipResult[]> {
  const results: ClipResult[] = []
  // Sequential on purpose: parallel HLS downloads get throttled and ffmpeg is already multi-threaded.
  for (const [index, clip] of clips.entries()) {
    const rank = index + 1
    const file = config.cut ? join(config.outDir, `clip-${String(rank).padStart(2, '0')}.mp4`) : null
    if (file) {
      deps.log(`Cutting clip ${rank}/${clips.length} (${formatTimestamp(clip.start)} → ${formatTimestamp(clip.end)})…`)
      await cutClip(config, deps, clip, file)
    }
    results.push({ ...clip, rank, file })
  }
  return results
}

export async function runPipeline(config: PipelineConfig, deps: PipelineDeps): Promise<PipelineResult> {
  validate(config)
  await mkdir(config.outDir, { recursive: true })

  const chat = await loadChat(config, deps)
  deps.log(`Analysing ${chat.messages.length} chat messages over ${Math.round(chat.durationSeconds / 60)} min…`)
  const analysis = analyzeChat(chat, { clips: { maxClips: config.maxClips } })
  deps.log(`Found ${analysis.peaks.length} chat peaks, selected ${analysis.clips.length} clips.`)

  const clips = await cutAll(config, deps, analysis.clips)
  const result: PipelineResult = {
    streamer: chat.streamer,
    durationSeconds: chat.durationSeconds,
    analysis,
    clips,
  }

  await writeFile(
    join(config.outDir, 'analysis.json'),
    JSON.stringify(
      {
        source: { vodId: config.vodId ?? null, videoFile: config.videoFile ?? null },
        streamer: result.streamer,
        durationSeconds: result.durationSeconds,
        bucketSeconds: analysis.bucketSeconds,
        buckets: analysis.buckets,
        peaks: analysis.peaks,
        clips,
      },
      null,
      2,
    ),
  )
  return result
}
