import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { binaries } from '../config.ts'
import { runCommand } from '../infra/process.ts'
import { createApp } from './app.ts'
import { createJobManager } from './jobs.ts'
import { renderClip } from './render.ts'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 5174

function port(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error(`Invalid PICCO_PORT: ${raw}`)
  return value
}

const outputRoot = resolve(process.env.PICCO_OUTPUT ?? 'output')
const bins = binaries()
const staticDir = resolve('dist', 'web')

const app = createApp({
  outputRoot,
  jobs: createJobManager({ outputRoot, bins, run: runCommand }),
  render: (runId, rank, request) => renderClip(outputRoot, runId, rank, request, { run: runCommand, ffmpeg: bins.ffmpeg }),
  ...(existsSync(staticDir) && { staticDir }),
})

const listenPort = port(process.env.PICCO_PORT)
app.listen(listenPort, HOST, () => {
  process.stdout.write(`Picco is running at http://localhost:${listenPort} (output: ${outputRoot})\n`)
})
