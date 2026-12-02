import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateLegacy } from '../../src/core/edl/migrate.ts'
import type { ClipProject } from '../../src/core/edl/types.ts'
import type { CommandResult } from '../../src/infra/process.ts'
import { previewProject, renderProject } from '../../src/server/project-render.ts'
import { getRun, type RunClip } from '../../src/server/runs.ts'
import { textLayer } from '../edl/fixtures.ts'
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

      const updated = await renderProject(root, 'run1', 1, projectOf({ range, cuts }), deps)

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
      expect(ass).toMatch(/,Tag,.*PICCO$/m)
      expect(updated.subtitles).toBe(true)
    })

    it('leaves the chat meter out of the signature when the cinema preset draws its own heat strip', async () => {
      const project = projectOf()
      const finish = { ...project.finish, signature: true }

      await renderProject(root, 'run1', 1, { ...project, finish }, deps)
      expect(ass).toMatch(/,Meter,/)
      await renderProject(root, 'run1', 1, { ...project, finish, preset: 'cinema' }, deps)
      expect(ass).not.toMatch(/,Meter,/)
      expect(ass).toMatch(/,Tag,.*PICCO$/m)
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
