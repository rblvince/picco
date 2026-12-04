import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileVideo } from '../../src/core/edl/compile.ts'
import type { ClipProject, Keyframe } from '../../src/core/edl/types.ts'
import { runCommand } from '../../src/infra/process.ts'
import { cutsOf, makeProject, still, videoLayer } from './fixtures.ts'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
const kf = (t: number, value: number, ease: Keyframe['ease'] = 'linear'): Keyframe => ({ t, value, ease })

/** Every effect at once: backdrop, animated scale and rotation, fades, border, a timed contain layer. */
const project: ClipProject = makeProject(
  [
    { id: 'bg', name: 'bg', visible: null, locked: false, kind: 'backdrop', crop: { x: 0, y: 0, width: 1, height: 1 }, blur: 100 },
    videoLayer('game', {
      transform: still({
        scale: [kf(0.5, 0.8, 'easeOut'), kf(2, 1.4)],
        rotation: [kf(0.5, -10), kf(3, 10, 'easeInOut')],
        x: [kf(0, 300), kf(4, 780)],
        opacity: [kf(0, 0), kf(0.5, 1), kf(4.5, 1), kf(5, 0)],
      }),
    }),
    videoLayer('cam', {
      visible: { start: 1, end: 4 },
      fit: 'contain',
      crop: { x: 0.7, y: 0.05, width: 0.25, height: 0.3 },
      box: { width: 460, height: 460 },
      border: { px: 6, color: 'yellow' },
      transform: still({ x: 300, y: 400 }),
    }),
  ],
  { source: { width: 1280, height: 720, fps: 30, start: 0, end: 6 }, ...cutsOf([{ start: 2, end: 2.4 }], { start: 0, end: 5.5 }) },
)

describe.skipIf(!hasFfmpeg)('compiled EDL graph with real ffmpeg', () => {
  let dir: string
  let source: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-edl-'))
    source = join(dir, 'source.mp4')
    await runCommand('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30:duration=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', source,
    ])
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('renders every effect into a 1080x1920 clip of the edited length', async () => {
    const output = join(dir, 'out.mp4')
    const keep = '[0:v]trim=start=0:end=2,setpts=PTS-STARTPTS[a];[0:v]trim=start=2.4:end=5.5,setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1:a=0[cutv]'
    await runCommand('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
      '-filter_complex', `${keep};${compileVideo(project, '[cutv]')}`,
      '-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', output,
    ])
    const { stdout } = await runCommand('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height:format=duration', '-of', 'default=nw=1', output,
    ])
    expect(stdout).toContain('width=1080')
    expect(stdout).toContain('height=1920')
    const duration = Number(/duration=([\d.]+)/.exec(stdout)?.[1])
    expect(duration).toBeGreaterThan(5)
    expect(duration).toBeLessThan(5.2)
  }, 60_000)
})
