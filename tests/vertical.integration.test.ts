import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCommand } from '../src/infra/process.ts'
import { migrateLegacy } from '../src/core/edl/migrate.ts'
import { projectArgs, projectPreviewArgs, type Layout } from '../src/infra/vertical.ts'

/** The generated source below, rendered whole as a migrated legacy clip. */
const SOURCE = { width: 1280, height: 720, fps: 30 }
const WHOLE = { start: 0, end: 1, sourceStart: 0, sourceEnd: 1, cuts: [], subtitles: false }

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

async function probeSize(file: string): Promise<string> {
  const { stdout } = await runCommand('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0',
    file,
  ])
  return stdout.trim()
}

describe.skipIf(!hasFfmpeg)('vertical rendering with real ffmpeg', () => {
  let dir: string
  let source: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-vertical-'))
    source = join(dir, 'source.mp4')
    await runCommand('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=1280x720:rate=30:duration=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      source,
    ])
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const layouts: readonly Layout[] = [
    { kind: 'blur' },
    { kind: 'crop' },
    { kind: 'facecam', cam: { x: 0.7, y: 0.05, width: 0.25, height: 0.3 } },
    { kind: 'blurzoom' },
    { kind: 'zoom' },
    { kind: 'pip', cam: { x: 0.7, y: 0.05, width: 0.25, height: 0.3 } },
    { kind: 'reaction', cam: { x: 0.7, y: 0.05, width: 0.25, height: 0.3 } },
  ]

  it.each(layouts)('renders a 1080x1920 clip with the $kind layout', async (layout) => {
    const output = join(dir, `${layout.kind}.mp4`)

    await runCommand('ffmpeg', projectArgs(source, migrateLegacy(layout, WHOLE, SOURCE), output))

    expect(await probeSize(output)).toBe('1080,1920')
  }, 60_000)

  it.each(layouts)('previews one 1080x1920 frame with the $kind layout', async (layout) => {
    const output = join(dir, `${layout.kind}.jpg`)

    await runCommand('ffmpeg', projectPreviewArgs(source, migrateLegacy(layout, WHOLE, SOURCE), output, 0.5))

    expect(await probeSize(output)).toBe('1080,1920')
  }, 60_000)
})
