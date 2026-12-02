import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { binaries, subtitleTools } from '../config.ts'
import { probeVideo } from '../infra/probe.ts'
import { createCommandRunner, runCommand } from '../infra/process.ts'
import { anthropicParse, claudeCaptionGenerator } from '../infra/claude-captions.ts'
import { DEFAULT_GEMINI_MODEL, geminiCaptionGenerator } from '../infra/gemini-captions.ts'
import { createApp } from './app.ts'
import { createCaptionWriter, type CaptionWriter } from './caption-writer.ts'
import { createJobManager } from './jobs.ts'
import { previewProject, renderProject } from './project-render.ts'
import { openProject, saveProject } from './projects.ts'
import { createProxies } from './proxy.ts'
import { createPublisher } from './publisher.ts'
import { previewClip, renderClip } from './render.ts'
import type { TikTokFeature } from './tiktok-routes.ts'
import { createTikTokService } from './tiktok-service.ts'
import { fileTokenStore } from './tiktok-store.ts'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 5174

function port(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error(`Invalid PICCO_PORT: ${raw}`)
  return value
}

if (existsSync('.env')) process.loadEnvFile('.env')

const describeError = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  return error.cause === undefined ? error.message : `${error.message}: ${describeError(error.cause)}`
}

const logError = (error: unknown): void => {
  process.stderr.write(`[picco] ${describeError(error)}\n`)
}

/** TikTok is optional: without both credentials the panel shows how to configure it. */
function tiktokFeature(outputRoot: string, listenPort: number): TikTokFeature | undefined {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim()
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim()
  if (!clientKey || !clientSecret) return undefined
  const http = { fetch: (url: string, init?: RequestInit) => fetch(url, init), now: Date.now }
  const service = createTikTokService({
    app: { clientKey, clientSecret, redirectUri: `http://${HOST}:${listenPort}/auth/tiktok/callback/` },
    store: fileTokenStore(resolve(outputRoot, '.tiktok')),
    http,
    logError,
  })
  const publisher = createPublisher({ outputRoot, accessToken: () => service.accessToken(), http, logError })
  return { service, publisher }
}

interface CaptionFeature {
  readonly writer: CaptionWriter
  readonly provider: string
}

/**
 * AI captions are optional: Gemini (free tier) when GEMINI_API_KEY is set, otherwise Claude with
 * ANTHROPIC_API_KEY; without either the panel explains how to enable them.
 */
function captionFeature(outputRoot: string): CaptionFeature | undefined {
  const geminiKey = process.env.GEMINI_API_KEY?.trim()
  if (geminiKey) {
    const model = process.env.PICCO_GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
    const generate = geminiCaptionGenerator({ apiKey: geminiKey, model })
    return { writer: createCaptionWriter({ outputRoot, generate }), provider: `Gemini (${model})` }
  }
  const claudeKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!claudeKey) return undefined
  return { writer: createCaptionWriter({ outputRoot, generate: claudeCaptionGenerator(anthropicParse(claudeKey)) }), provider: 'Claude' }
}

const outputRoot = resolve(process.env.PICCO_OUTPUT ?? 'output')
const bins = binaries()
const subtitles = subtitleTools()
const staticDir = resolve('dist', 'web')
const listenPort = port(process.env.PICCO_PORT)
const tiktok = tiktokFeature(outputRoot, listenPort)
const captions = captionFeature(outputRoot)

/** Editor encodes: a stuck ffmpeg is killed after 10 minutes (renders take about one), and at most 3 run at once. */
const ENCODE_TIMEOUT_MS = 10 * 60 * 1000
const MAX_ENCODES = 3
const encode = createCommandRunner({ timeoutMs: ENCODE_TIMEOUT_MS, maxConcurrent: MAX_ENCODES })
/** Whisper gets its own lane: one at a time, with a looser limit, so it neither starves encodes nor gets killed early. */
const TRANSCRIBE_TIMEOUT_MS = 30 * 60 * 1000
const transcribe = createCommandRunner({ timeoutMs: TRANSCRIBE_TIMEOUT_MS, maxConcurrent: 1 })
const media = { run: encode, ffmpeg: bins.ffmpeg, probe: (path: string) => probeVideo(encode, bins.ffmpeg, path) }
const proxies = createProxies(media)

const app = createApp({
  outputRoot,
  jobs: createJobManager({ outputRoot, bins, run: runCommand }),
  preview: (runId, rank, request) => previewClip(outputRoot, runId, rank, request, media),
  render: (runId, rank, request) => renderClip(outputRoot, runId, rank, request, { ...media, subtitles, transcribe }),
  projects: {
    open: (runId, rank) => openProject(outputRoot, runId, rank, media.probe),
    save: (runId, rank, body) => saveProject(outputRoot, runId, rank, body),
    render: (runId, rank, project) => renderProject(outputRoot, runId, rank, project, { ...media, subtitles, transcribe }),
    preview: (runId, rank, request) => previewProject(outputRoot, runId, rank, request, media),
    proxy: (runId, rank) => proxies.path(outputRoot, runId, rank),
  },
  logError,
  ...(existsSync(staticDir) && { staticDir }),
  ...(tiktok && { tiktok }),
  ...(captions && { captions: captions.writer }),
})

app.listen(listenPort, HOST, () => {
  const tiktokState = tiktok ? 'TikTok ready' : 'TikTok not configured'
  const captionState = captions ? `AI captions ready (${captions.provider})` : 'AI captions not configured'
  process.stdout.write(`Picco is running at http://localhost:${listenPort} (output: ${outputRoot}, ${tiktokState}, ${captionState})\n`)
})
