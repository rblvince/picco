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
import { fileRoughTaste } from './rough-taste.ts'
import { createTaste } from './taste.ts'
import { measureRun } from './taste-measure.ts'
import type { LibraryFeature } from './library-routes.ts'
import { fileLibraryStore, fileScheduleStore } from './library-store.ts'
import { createOutbox } from './outbox.ts'
import { previewProject, renderProject } from './project-render.ts'
import { openProject, saveProject } from './projects.ts'
import { createProxies } from './proxy.ts'
import { createPublisher, type Publisher, type PublishJob } from './publisher.ts'
import { previewClip, renderClip } from './render.ts'
import { clipReady, createScheduler, runScheduler } from './scheduler.ts'
import { clipSpeech } from './speech.ts'
import type { TikTokFeature } from './tiktok-routes.ts'
import { createTikTokService } from './tiktok-service.ts'
import { fileTokenStore } from './tiktok-store.ts'
import { HttpError } from './errors.ts'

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
function tiktokFeature(
  outputRoot: string,
  listenPort: number,
  onSettled: (job: PublishJob) => void,
): TikTokFeature | undefined {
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
  const publisher = createPublisher({ outputRoot, accessToken: () => service.accessToken(), http, logError, onSettled })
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
/** Finished sends are reported to the scheduler, created below once the publisher exists. */
let settleSend: (job: PublishJob) => void = () => {}
const tiktok = tiktokFeature(outputRoot, listenPort, (job) => settleSend(job))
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

/** How often the scheduler looks for a due calendar slot. */
const SCHEDULER_TICK_MS = 60_000
/** Without TikTok the queue still fills up; a due slot just records why it could not send. */
const offlinePublisher: Pick<Publisher, 'start' | 'list'> = {
  start: async () => {
    throw new HttpError(503, 'TikTok non configurato: aggiungi TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET in .env')
  },
  list: () => [],
}
const libraryDir = resolve(outputRoot, '.picco')
const isReady = clipReady(outputRoot)
const now = (): Date => new Date()
const reportDamaged = (setAside: string): void => logError(new Error(`Damaged library file set aside: ${setAside}`))
const libraryStores = { store: fileLibraryStore(libraryDir, reportDamaged), schedule: fileScheduleStore(libraryDir, reportDamaged) }
// TikTok only accepts posts from the browser for this account: due clips go to output/da-pubblicare for Jarvis.
const outbox = createOutbox(outputRoot, now)
const scheduler = createScheduler({
  library: libraryStores.store,
  schedule: libraryStores.schedule,
  publisher: tiktok?.publisher ?? offlinePublisher,
  isReady,
  now,
  handoff: async (key) => (await outbox.sync(key))?.caption ?? null,
})
settleSend = (job) => {
  scheduler.settle(job).catch(logError)
}
const library: LibraryFeature = { ...libraryStores, scheduler, isReady, now, outbox }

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
    speech: (runId, rank) => clipSpeech(outputRoot, runId, rank, { ...media, subtitles, transcribe }),
  },
  logError,
  ...(existsSync(staticDir) && { staticDir }),
  ...(tiktok && { tiktok }),
  ...(captions && { captions: captions.writer }),
  library,
  roughTaste: fileRoughTaste(libraryDir, reportDamaged),
  houseStyle: true,
  taste: createTaste({
    outputRoot,
    measure: (runId) => measureRun(outputRoot, runId, { ffmpeg: bins.ffmpeg, run: encode, subtitles, transcribe }, now),
    logError,
  }),
})

// A failed recovery must not keep the server down: the interrupted sends simply stay "sending".
await scheduler.recover().catch(logError)
// Clips that passed «Monta» before the outbox existed (or while the server was down) get their export now.
const waiting = (await libraryStores.store.load().catch((error: unknown) => (logError(error), { entries: [] }))).entries.filter((e) => e.state === 'queued' || e.state === 'due')
for (const entry of waiting) await outbox.sync(entry).catch(logError)
runScheduler(scheduler, SCHEDULER_TICK_MS, logError)

app.listen(listenPort, HOST, () => {
  const tiktokState = tiktok ? 'TikTok ready' : 'TikTok not configured'
  const captionState = captions ? `AI captions ready (${captions.provider})` : 'AI captions not configured'
  process.stdout.write(`Picco is running at http://localhost:${listenPort} (output: ${outputRoot}, ${tiktokState}, ${captionState})\n`)
})
