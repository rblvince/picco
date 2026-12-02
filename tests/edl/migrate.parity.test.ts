import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileVideo } from '../../src/core/edl/compile.ts'
import { migrateLegacy } from '../../src/core/edl/migrate.ts'
import { runCommand } from '../../src/infra/process.ts'
import type { Layout } from '../../src/infra/vertical.ts'
import { legacyLayoutGraph } from './legacy-filter.ts'

const FFMPEG = resolve('bin/ffmpeg')
/**
 * On testsrc2's hard synthetic edges, resampling alone (scale-then-crop vs crop-then-scale, zoompan's
 * integer panning) costs 33–39 dB; a 1 px misplacement measures 27–29 dB and a wrong layout 15–20.
 */
const MIN_PSNR_DB = 32
const CAM = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }
const SOURCE = { width: 1920, height: 1080, fps: 30 }
const CLIP = { start: 0, end: 6, sourceStart: 0, sourceEnd: 6, cuts: [], subtitles: false }

const LAYOUTS: readonly Layout[] = [
  { kind: 'blur' },
  { kind: 'blurzoom' },
  { kind: 'crop' },
  { kind: 'zoom' },
  { kind: 'facecam', cam: CAM },
  { kind: 'reaction', cam: CAM },
  { kind: 'pip', cam: CAM },
]

describe.skipIf(!existsSync(FFMPEG))('migrated formats match the legacy render (PSNR at t = 1 s)', () => {
  let dir: string
  let source: string

  const frame = async (graph: string, output: string): Promise<void> => {
    await runCommand(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-filter_complex', graph, '-map', '[v]', '-ss', '1', '-frames:v', '1', output])
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-parity-'))
    source = join(dir, 'source.mp4')
    await runCommand(FFMPEG, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', source,
    ])
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it.each(LAYOUTS)('$kind', async (layout) => {
    const legacy = join(dir, `${layout.kind}-legacy.png`)
    const migrated = join(dir, `${layout.kind}-edl.png`)
    await frame(legacyLayoutGraph(layout), legacy)
    await frame(compileVideo(migrateLegacy(layout, CLIP, SOURCE)), migrated)
    const { stderr } = await runCommand(FFMPEG, ['-hide_banner', '-i', legacy, '-i', migrated, '-lavfi', 'psnr', '-f', 'null', '-'])
    const psnr = Number(/average:(inf|[\d.]+)/.exec(stderr)?.[1]?.replace('inf', 'Infinity'))
    expect(psnr).toBeGreaterThanOrEqual(MIN_PSNR_DB)
  }, 60_000)
})
