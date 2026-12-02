import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { analyzeChat, type Analysis } from './core/analyze.ts'
import { parseTwitchDownloaderChat } from './core/chat-parse.ts'
import type { ChatLog, Clip } from './core/types.ts'
import { chatDownloadArgs, ffmpegCutArgs, formatTimestamp, ytDlpSectionArgs } from './infra/media.ts'
import { dropCookieJar, hasCookieJar, prepareCookieJar, sealCookieJar } from './infra/cookie-jar.ts'
import type { CommandRunner } from './infra/process.ts'
import { parseVodId } from './infra/twitch.ts'
import { migrateLegacy, type SourceVideo } from './core/edl/migrate.ts'
import { projectArgs, type Layout } from './infra/vertical.ts'

export interface Binaries {
  readonly ytDlp: string
  readonly twitchDownloader: string
  readonly ffmpeg: string
  /** Browser to read the Twitch session from, for subscriber-only VODs. */
  readonly ytDlpCookiesBrowser?: string
  /** Where that session is saved, so the browser (and the macOS Keychain) is read only once. */
  readonly ytDlpCookieJar?: string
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
  /** Vertical 9:16 layout for the final clip; absent or null keeps the horizontal cut. */
  readonly layout?: Layout | null
}

export interface PipelineDeps {
  readonly run: CommandRunner
  readonly log: (line: string) => void
  /** Size and frame rate of a cut, read before it is rendered as 9:16. */
  readonly probe: (path: string) => Promise<SourceVideo>
}

export interface ClipResult extends Clip {
  readonly rank: number
  /** Final clip ready to publish (vertical when a layout is set). */
  readonly file: string | null
  /** Horizontal cut the final clip was rendered from; kept for re-rendering. */
  readonly sourceFile: string | null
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
  const vodId = parseVodId(config.vodId ?? '')
  try {
    await downloadSection(config, deps, vodId, clip, file)
  } catch (error: unknown) {
    throw explainDownloadError(error, vodId, config.bins.ytDlpCookiesBrowser)
  }
}

const SUBSCRIBER_ONLY = /subscriber-only/i
const isSubscriberOnly = (error: unknown): boolean => error instanceof Error && SUBSCRIBER_ONLY.test(error.message)

/** Uses the saved Twitch session when there is one; reads the browser only to create or renew it. */
async function downloadSection(config: PipelineConfig, deps: PipelineDeps, vodId: string, clip: Clip, file: string): Promise<void> {
  const { ytDlp, ytDlpCookiesBrowser: browser, ytDlpCookieJar: jar } = config.bins
  if (!browser || !jar) {
    await deps.run(ytDlp, ytDlpSectionArgs(vodId, clip, file, browser ? { cookiesBrowser: browser } : {}))
    return
  }
  // A crash between yt-dlp's dump and the seal would leave every browser cookie in the jar.
  await sealCookieJar(jar)
  if (await hasCookieJar(jar)) {
    try {
      await deps.run(ytDlp, ytDlpSectionArgs(vodId, clip, file, { cookieJar: jar }))
      return
    } catch (error: unknown) {
      if (!isSubscriberOnly(error)) throw error
      deps.log(`Saved Twitch session rejected: reading it again from ${browser}…`)
    }
  }
  await exportBrowserSession(config, deps, { vodId, clip, file, browser, jar })
}

interface ExportRequest {
  readonly vodId: string
  readonly clip: Clip
  readonly file: string
  readonly browser: string
  readonly jar: string
}

/** One download that reads the browser and saves its Twitch cookies; a session that cannot open the VOD is forgotten. */
async function exportBrowserSession(config: PipelineConfig, deps: PipelineDeps, request: ExportRequest): Promise<void> {
  const { vodId, clip, file, browser, jar } = request
  await prepareCookieJar(jar)
  try {
    await deps.run(config.bins.ytDlp, ytDlpSectionArgs(vodId, clip, file, { cookiesBrowser: browser, cookieJar: jar }))
  } catch (error: unknown) {
    if (isSubscriberOnly(error)) await dropCookieJar(jar)
    throw error
  } finally {
    // Never keep a jar that could not be filtered; a seal failure must not hide yt-dlp's own error.
    await sealCookieJar(jar).catch(() => dropCookieJar(jar))
  }
}

/** yt-dlp's login error is cryptic in the UI: say what it means and how to fix it. */
function explainDownloadError(error: unknown, vodId: string, cookiesBrowser: string | undefined): unknown {
  if (!(error instanceof Error) || !isSubscriberOnly(error)) return error
  const fix = cookiesBrowser
    ? `il browser "${cookiesBrowser}" non ha una sessione Twitch abbonata a questo canale: accedi a twitch.tv in quel browser e riprova`
    : 'imposta PICCO_YTDLP_COOKIES_BROWSER (es. chrome) nel file .env, con una sessione Twitch abbonata al canale, e riavvia Picco'
  return new Error(`Il VOD ${vodId} è riservato agli abbonati: ${fix}.`, { cause: error })
}

async function produceClip(
  config: PipelineConfig,
  deps: PipelineDeps,
  clip: Clip,
  rank: number,
  total: number,
): Promise<ClipResult> {
  if (!config.cut) return { ...clip, rank, file: null, sourceFile: null }

  const name = `clip-${String(rank).padStart(2, '0')}`
  const layout = config.layout ?? null
  const file = join(config.outDir, `${name}.mp4`)
  const sourceFile = layout ? join(config.outDir, `${name}.source.mp4`) : file

  deps.log(`Cutting clip ${rank}/${total} (${formatTimestamp(clip.start)} → ${formatTimestamp(clip.end)})…`)
  await cutClip(config, deps, clip, sourceFile)
  if (layout) {
    deps.log(`Rendering clip ${rank}/${total} as 9:16 (${layout.kind})…`)
    const whole = { start: clip.start, end: clip.end, sourceStart: clip.start, sourceEnd: clip.end, cuts: [], subtitles: false }
    const project = migrateLegacy(layout, whole, await deps.probe(sourceFile))
    await deps.run(config.bins.ffmpeg, projectArgs(sourceFile, project, file))
  }
  return { ...clip, rank, file, sourceFile }
}

async function cutAll(config: PipelineConfig, deps: PipelineDeps, clips: readonly Clip[]): Promise<ClipResult[]> {
  const results: ClipResult[] = []
  // Sequential on purpose: parallel HLS downloads get throttled and ffmpeg is already multi-threaded.
  for (const [index, clip] of clips.entries()) {
    results.push(await produceClip(config, deps, clip, index + 1, clips.length))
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
        layout: config.layout ?? null,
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
