import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrateLegacy } from '../../src/core/edl/migrate.ts'
import type { ClipProject } from '../../src/core/edl/types.ts'
import { openProject, saveProject } from '../../src/server/projects.ts'
import { getRun, type RunClip } from '../../src/server/runs.ts'
import { makeRun } from './helpers.ts'

const SOURCE = { width: 1920, height: 1080, fps: 30 }

describe('clip projects', () => {
  let root: string
  let dir: string
  let clip: RunClip
  const probe = vi.fn(async () => SOURCE)

  const projectOf = (): ClipProject => migrateLegacy({ kind: 'blur' }, clip, SOURCE)

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-projects-'))
    dir = await makeRun(root, 'run1')
    clip = (await getRun(root, 'run1')).clips[0]!
    probe.mockClear()
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  describe('openProject', () => {
    it('migrates the legacy clip from its probed source without saving anything', async () => {
      const project = await openProject(root, 'run1', 1, probe)

      expect(project).toMatchObject({ revision: 0, preset: 'blur', segments: [{ id: 's1', source: { start: clip.start, end: clip.end } }] })
      expect(project.source).toMatchObject({ ...SOURCE, start: clip.sourceStart, end: clip.sourceEnd })
      expect(probe).toHaveBeenCalledWith(join(dir, clip.sourceFile!))
      expect(existsSync(join(dir, 'clip-01.project.json'))).toBe(false)
    })

    it('opens a new clip with subtitles, signature and punch-in on, the loop off', async () => {
      const project = await openProject(root, 'run1', 1, probe)

      expect(project.finish).toMatchObject({ subtitles: true, signature: true, punchIn: true, loop: false })
    })

    it('keeps the finish of a saved project as the user left it', async () => {
      const off = projectOf()
      await saveProject(root, 'run1', 1, { ...off, finish: { ...off.finish, subtitles: false, signature: false, punchIn: false } })

      expect((await openProject(root, 'run1', 1, probe)).finish).toMatchObject({ subtitles: false, signature: false, punchIn: false })
    })

    it('returns the saved project once there is one, without probing again', async () => {
      await saveProject(root, 'run1', 1, projectOf())

      expect(await openProject(root, 'run1', 1, probe)).toMatchObject({ revision: 1 })
      expect(probe).not.toHaveBeenCalled()
    })

    it('refuses a missing clip and a clip that was never cut', async () => {
      await expect(openProject(root, 'run1', 9, probe)).rejects.toMatchObject({ status: 404 })
      const analysisPath = join(dir, 'analysis.json')
      const analysis = JSON.parse(await readFile(analysisPath, 'utf8'))
      analysis.clips[0].file = null
      await writeFile(analysisPath, JSON.stringify(analysis))
      await expect(openProject(root, 'run1', 1, probe)).rejects.toMatchObject({ status: 409 })
    })

    it('falls back to the legacy edit when the project file is damaged, so the clip stays editable', async () => {
      await writeFile(join(dir, 'clip-01.project.json'), '{"version":1,"layers":"nope"}')

      expect(await openProject(root, 'run1', 1, probe)).toMatchObject({ revision: 0, preset: 'blur' })

      await writeFile(join(dir, 'clip-01.project.json'), '{not json')
      expect(await openProject(root, 'run1', 1, probe)).toMatchObject({ revision: 0 })
    })

    it('reopens a project saved before the clip was cut again as the new cut, keeping its revision', async () => {
      await saveProject(root, 'run1', 1, projectOf())
      const analysisPath = join(dir, 'analysis.json')
      const analysis = JSON.parse(await readFile(analysisPath, 'utf8'))
      analysis.clips[0].sourceStart -= 5
      await writeFile(analysisPath, JSON.stringify(analysis))
      const recut = (await getRun(root, 'run1')).clips[0]!

      const project = await openProject(root, 'run1', 1, probe)

      expect(project).toMatchObject({ revision: 1, source: { start: recut.sourceStart } })
      await expect(saveProject(root, 'run1', 1, project)).resolves.toEqual({ revision: 2 })
    })
  })

  describe('saveProject', () => {
    it('saves over a damaged project file from revision 0, keeping the damaged copy aside', async () => {
      await writeFile(join(dir, 'clip-01.project.json'), '{not json')

      expect(await saveProject(root, 'run1', 1, projectOf())).toEqual({ revision: 1 })

      expect(await readFile(join(dir, 'clip-01.project.json.bad'), 'utf8')).toBe('{not json')
      expect(JSON.parse(await readFile(join(dir, 'clip-01.project.json'), 'utf8')).revision).toBe(1)
    })

    it('stores the project atomically beside the clip with the next revision', async () => {
      expect(await saveProject(root, 'run1', 1, projectOf())).toEqual({ revision: 1 })
      expect(await saveProject(root, 'run1', 1, { ...projectOf(), revision: 1 })).toEqual({ revision: 2 })

      const stored = JSON.parse(await readFile(join(dir, 'clip-01.project.json'), 'utf8'))
      expect(stored.revision).toBe(2)
      expect(existsSync(join(dir, 'clip-01.project.json.tmp'))).toBe(false)
    })

    it('refuses a stale revision, so two tabs never overwrite each other', async () => {
      await saveProject(root, 'run1', 1, projectOf())
      await expect(saveProject(root, 'run1', 1, projectOf())).rejects.toMatchObject({ status: 409 })
    })

    it('serialises concurrent saves: only one of two edits of the same revision wins', async () => {
      const results = await Promise.allSettled([saveProject(root, 'run1', 1, projectOf()), saveProject(root, 'run1', 1, projectOf())])
      expect(results.map((result) => result.status).toSorted()).toEqual(['fulfilled', 'rejected'])
    })

    it('rejects an invalid project with the path of the problem', async () => {
      const broken = { ...projectOf(), audio: { gainDb: 99, muted: false } }
      await expect(saveProject(root, 'run1', 1, broken)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^audio\.gainDb: /) })
      await expect(saveProject(root, 'run1', 1, 'nope')).rejects.toMatchObject({ status: 400 })
    })

    it('rejects a project whose source is not the source of this clip', async () => {
      const project = projectOf()
      const moved = { ...project, source: { ...project.source, start: project.source.start + 30, end: project.source.end + 30 } }
      await expect(saveProject(root, 'run1', 1, moved)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/source/) })
    })

    it('refuses a missing clip', async () => {
      await expect(saveProject(root, 'run1', 9, projectOf())).rejects.toMatchObject({ status: 404 })
    })
  })
})
