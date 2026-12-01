import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { binaries, subtitleTools } from '../config.ts'
import { runCommand } from '../infra/process.ts'
import { createApp } from './app.ts'
import { createJobManager } from './jobs.ts'
import { createPublisher } from './publisher.ts'
import { renderClip } from './render.ts'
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

const logError = (error: unknown): void => {
  process.stderr.write(`[picco] ${error instanceof Error ? error.message : String(error)}\n`)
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

const outputRoot = resolve(process.env.PICCO_OUTPUT ?? 'output')
const bins = binaries()
const subtitles = subtitleTools()
const staticDir = resolve('dist', 'web')
const listenPort = port(process.env.PICCO_PORT)
const tiktok = tiktokFeature(outputRoot, listenPort)

const app = createApp({
  outputRoot,
  jobs: createJobManager({ outputRoot, bins, run: runCommand }),
  render: (runId, rank, request) => renderClip(outputRoot, runId, rank, request, { run: runCommand, ffmpeg: bins.ffmpeg, subtitles }),
  logError,
  ...(existsSync(staticDir) && { staticDir }),
  ...(tiktok && { tiktok }),
})

app.listen(listenPort, HOST, () => {
  const tiktokState = tiktok ? 'TikTok ready' : 'TikTok not configured'
  process.stdout.write(`Picco is running at http://localhost:${listenPort} (output: ${outputRoot}, ${tiktokState})\n`)
})
