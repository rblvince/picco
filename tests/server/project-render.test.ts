import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatAssTime } from '../../src/core/ass.ts'
import { withColdOpen } from '../../src/core/edl/cold-open.ts'
import { migrateLegacy } from '../../src/core/edl/migrate.ts'
import type { ClipProject } from '../../src/core/edl/types.ts'
import type { CommandResult } from '../../src/infra/process.ts'
import { sfxPath } from '../../src/infra/vertical.ts'
import { previewProject, renderProject } from '../../src/server/project-render.ts'
import { getRun, type RunClip } from '../../src/server/runs.ts'
import { cutsOf, textLayer } from '../edl/fixtures.ts'
import { makeRun, writeOutputs } from './helpers.ts'

const SOURCE = { width: 1920, height: 1080, fps: 30 }
const NO_FINISH = { subtitles: false, signature: false, punchIn: false, loop: false }

describe('project renders', () => {
  let root: string
  let dir: string
  let clip: RunClip
  let calls: Array<{ cmd: string; args: readonly string[] }>
  let ass: string

  const filterOf = (args: readonly string[]): string => args[args.indexOf('-filter_complex') + 1] ?? ''
  const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, { cmd, args }]
    const match = /ass=filename='([^']+)'/.exec(filterOf(args))
    if (match) ass = await readFile(match[1]!, 'utf8')
    if (cmd === 'whisper-cli') {
      const transcript = { transcription: [{ offsets: { from: 6000, to: 6400 }, text: ' ciao' }] }
      await writeFile(`${args[args.indexOf('-of') + 1]}.json`, JSON.stringify(transcript))
      return { stdout: '', stderr: '' }
    }
    const output = args.at(-1)
    if (output?.endsWith('.jpg')) await writeFile(output, 'fake jpeg')
    return writeOutputs(cmd, args)
  }
  const deps = { run, ffmpeg: 'ffmpeg', probe: async () => SOURCE }
  const withWhisper = { ...deps, subtitles: { whisper: 'whisper-cli', model: '/models/model.bin' } }

  const projectOf = (overrides: Partial<ClipProject> = {}): ClipProject => {
    const base = migrateLegacy({ kind: 'blur' }, clip, SOURCE)
    return { ...base, finish: { ...base.finish, ...NO_FINISH }, ...overrides }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-project-render-'))
    dir = await makeRun(root, 'run1')
    clip = (await getRun(root, 'run1')).clips[0]!
    calls = []
    ass = ''
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  describe('renderProject', () => {
    it('renders the project from the horizontal source and records the edit on the clip', async () => {
      const range = { start: clip.sourceStart + 2, end: clip.sourceEnd - 2 }
      const cuts = [{ start: range.start + 4, end: range.start + 5 }]

      const updated = await renderProject(root, 'run1', 1, projectOf(cutsOf(cuts, range)), deps)

      expect(calls).toHaveLength(1)
      const { args } = calls[0]!
      expect(args[args.indexOf('-i') + 1]).toBe(join(dir, 'clip-01.source.mp4'))
      expect(filterOf(args)).toContain('[cutv]')
      expect(filterOf(args)).not.toContain('ass=')
      expect(updated).toMatchObject({ ...range, cuts, subtitles: false, layout: { kind: 'blur' } })
      expect(existsSync(join(dir, 'clip-01.project.json'))).toBe(false)
    })

    it('forgets the legacy layout when the project uses an editor-only preset', async () => {
      expect(await renderProject(root, 'run1', 1, projectOf({ preset: 'split' }), deps)).toMatchObject({ layout: null })
      expect(await renderProject(root, 'run1', 1, projectOf({ preset: null }), deps)).toMatchObject({ layout: null })
    })

    it('burns editor texts through an ASS script without asking whisper', async () => {
      const project = projectOf()
      await renderProject(root, 'run1', 1, { ...project, layers: [...project.layers, textLayer('title')] }, deps)

      expect(calls.map((call) => call.cmd)).toEqual(['ffmpeg'])
      expect(ass).toMatch(/^Dialogue: .*CHE COLPO$/m)
      expect(ass).not.toMatch(/,Bar,/)
    })

    it('adds karaoke and signature when the finish asks for them', async () => {
      const project = projectOf()
      const finish = { ...project.finish, subtitles: true, signature: true }

      const updated = await renderProject(root, 'run1', 1, { ...project, finish }, withWhisper)

      expect(calls.map((call) => call.cmd)).toEqual(['ffmpeg', 'whisper-cli', 'ffmpeg'])
      expect(ass).toMatch(/,Caption,.*CIAO/)
      expect(ass).toMatch(/,DBlack,.*PICCO$/m)
      expect(updated.subtitles).toBe(true)
    })

    it('opens on the peak: the moment first, no flash on the seam, the peak tag on its second showing', async () => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }
      const opened = withColdOpen({ ...project, finish }, { start: clip.peakAt - 0.3, end: clip.peakAt + 1.2 })
      const first = opened.segments[1]!.source

      await renderProject(root, 'run1', 1, opened, deps)

      const tagAt = formatAssTime(1.5 + clip.peakAt - first.start)
      expect(ass).toMatch(new RegExp(`^Dialogue: 26,${tagAt.replace(/\./g, '\\.')},.*IL PICCO$`, 'm'))
      expect(ass).not.toMatch(/^Dialogue: 32,/m)
    })

    it('turns the spoken word on an emphasis into a keyword', async () => {
      const project = projectOf()
      const finish = { ...project.finish, subtitles: true }

      await renderProject(root, 'run1', 1, { ...project, finish, emphases: [clip.sourceStart + 6.2] }, withWhisper)

      expect(ass).toMatch(/\\fscx135\\fscy135\\t\(0,\d+,\\fscx115\\fscy115\)\}CIAO/)
    })

    it('punches in on each emphasis at its time on the edited clip', async () => {
      const project = projectOf()
      const start = project.segments[0]!.source.start

      await renderProject(root, 'run1', 1, { ...project, emphases: [start + 3.25] }, deps)

      expect(filterOf(calls[0]!.args)).toContain('(n/30-3.250)')
    })

    it('mixes the sound cues of the edit at their times on the clip', async () => {
      const project = projectOf()
      const start = project.segments[0]!.source.start

      await renderProject(root, 'run1', 1, { ...project, audio: { ...project.audio, cues: [{ at: start + 2, sound: 'impact' }] } }, deps)

      expect(calls[0]!.args).toContain(sfxPath('impact'))
      expect(filterOf(calls[0]!.args)).toContain('adelay=2000:all=1')
    })

    it('punches in on the peak of the clip proper, after the cold open', async () => {
      const project = projectOf()
      const finish = { ...project.finish, punchIn: true }
      const opened = withColdOpen({ ...project, finish }, { start: clip.peakAt - 0.3, end: clip.peakAt + 1.2 })
      const first = opened.segments[1]!.source

      await renderProject(root, 'run1', 1, opened, deps)

      expect(filterOf(calls[0]!.args)).toContain(`(n/30-${(1.5 + clip.peakAt - first.start).toFixed(3)})`)
    })

    it('draws no clock, meter or chat cards over the picture, and no chat panel over a focus frame', async () => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }

      await renderProject(root, 'run1', 1, { ...project, finish, preset: 'focus' }, deps)
      expect(ass).not.toMatch(/LIVE/)
      expect(ass).not.toMatch(/MSG\/S/)
    })

    it.each(['cinema', 'split'] as const)('gives the real chat its own panel under a %s picture, with authors and the loudest reaction', async (preset) => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }
      const at = (offset: number) => clip.peakAt + offset
      const comment = (offset: number, user: string, body: string) => ({ content_offset_seconds: at(offset), commenter: { _id: user, display_name: user }, message: { body } })
      const comments = [
        comment(-2, 'Mario', 'ma dai'),
        comment(-1, 'Luca', 'NOOO'),
        comment(-0.5, 'Anna', 'nooooo'),
        comment(0, 'Gio', 'Nooo!'),
        comment(0.2, 'Bea', 'che giocata'),
      ]
      await writeFile(join(dir, 'chat.json'), JSON.stringify({ comments }))

      await renderProject(root, 'run1', 1, { ...project, finish, preset }, deps)

      expect(ass).toMatch(/CHAT LIVE$/m)
      expect(ass).toContain('Mario{\\c&HFFFFFF&}  ma dai')
      expect(ass).toContain('Bea{\\c&HFFFFFF&}  che giocata')
      expect(ass).toMatch(/«NOOO» ×3$/m)
    })

    const BADGE_TEXT = /\\fs46\\fad\(120,0\)\}IL PICCO/
    const mascotOf = (args: readonly string[]): boolean => args.some((arg) => arg.endsWith('assets/mascot/bulbo.png'))

    it.each(['cinema', 'split'] as const)('puts the Bulbo over a %s clip and the pixel logo in place of the badge', async (preset) => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }

      await renderProject(root, 'run1', 1, { ...project, finish, preset }, deps)

      const args = calls.at(-1)!.args
      expect(mascotOf(args)).toBe(true)
      expect(filterOf(args)).toContain('[mzs0]overlay=')
      expect(args.some((arg) => arg.endsWith('assets/mascot/logo.png'))).toBe(true)
      expect(ass).toContain('IL PICCO')
      expect(ass).not.toMatch(BADGE_TEXT)
    })

    it('keeps the text badge and no mascot over a focus frame', async () => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }

      await renderProject(root, 'run1', 1, { ...project, finish, preset: 'focus' }, deps)

      expect(mascotOf(calls.at(-1)!.args)).toBe(false)
      expect(ass).toMatch(BADGE_TEXT)
    })

    it('draws no mascot without the signature', async () => {
      await renderProject(root, 'run1', 1, projectOf({ preset: 'cinema' }), deps)
      expect(mascotOf(calls.at(-1)!.args)).toBe(false)
    })

    it('seats the captions on the bottom edge of the picture when the chat panel is under it', async () => {
      const project = projectOf()
      const finish = { ...project.finish, subtitles: true }

      await renderProject(root, 'run1', 1, { ...project, finish, preset: 'cinema' }, withWhisper)

      expect(ass).toMatch(/,Caption,,0,0,8\d\d,,/)
    })

    it('answers 503 for karaoke without whisper and 400 for a project that does not fit the clip', async () => {
      const project = projectOf()
      await expect(renderProject(root, 'run1', 1, { ...project, finish: { ...project.finish, subtitles: true } }, deps)).rejects.toMatchObject({ status: 503 })
      const moved = { ...project, source: { ...project.source, start: project.source.start - 1 } }
      await expect(renderProject(root, 'run1', 1, moved, deps)).rejects.toMatchObject({ status: 400 })
      expect(calls).toEqual([])
    })
  })

  describe('previewProject', () => {
    it('returns one frame of the project at an output second, with no file left behind', async () => {
      const image = await previewProject(root, 'run1', 1, { project: projectOf(), at: 3 }, deps)

      expect(image.toString()).toBe('fake jpeg')
      const { args } = calls[0]!
      expect(args[args.indexOf('-ss') + 1]).toBe('3.000')
      expect(args).toContain('-frames:v')
      expect(existsSync(String(args.at(-1)))).toBe(false)
    })

    it('rejects an invalid project before spawning ffmpeg', async () => {
      await expect(previewProject(root, 'run1', 1, { project: { version: 1 }, at: 0 }, deps)).rejects.toMatchObject({ status: 400 })
      expect(calls).toEqual([])
    })
  })
})
