import { readFile } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type ProjectFeature } from '../../src/server/app.ts'
import { HttpError } from '../../src/server/errors.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import { openProject, saveProject } from '../../src/server/projects.ts'
import { makeRun } from './helpers.ts'

const SOURCE = { width: 1920, height: 1080, fps: 30 }
const jobs = { start: vi.fn(), get: vi.fn(), list: vi.fn(() => []) } as unknown as JobManager

describe('approving is editing (house style S6)', () => {
  let root: string
  let dir: string
  const renderProject = vi.fn()

  const projects = (): ProjectFeature => ({
    open: (id, rank) => openProject(root, id, rank, async () => SOURCE),
    save: (id, rank, body) => saveProject(root, id, rank, body),
    render: renderProject,
    preview: vi.fn(),
    proxy: vi.fn(),
    speech: async () => {
      throw new HttpError(503, 'no whisper in tests')
    },
  })
  const app = (houseStyle = true) => createApp({ outputRoot: root, jobs, render: vi.fn(), projects: projects(), houseStyle })
  const clip = '/api/runs/run1/clips/1'
  const projectFile = () => join(dir, 'clip-01.project.json')

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-house-'))
    dir = await makeRun(root, 'run1')
    renderProject.mockReset()
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('an approved clip is edited in the house style, rendered and saved, with no further choice', async () => {
    renderProject.mockResolvedValue({ ok: true })
    const approved = await request(app()).patch(clip).send({ status: 'approved' }).expect(200)
    expect(approved.body.data.editing).toMatch(/^(queued|editing)$/)

    await vi.waitFor(async () => {
      const saved = JSON.parse(await readFile(projectFile(), 'utf8'))
      expect(saved.finish).toMatchObject({ subtitles: true, signature: true, punchIn: true, zoomCuts: true, loop: true })
      expect(saved.revision).toBe(1)
    })
    expect(renderProject).toHaveBeenCalledOnce()
    expect(renderProject.mock.calls[0]?.slice(0, 2)).toEqual(['run1', 1])
  })

  it('shows the clip as being edited, and refuses a hand render meanwhile', async () => {
    let release = (): void => {}
    renderProject.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)))
    const server = app()
    await request(server).patch(clip).send({ status: 'approved' }).expect(200)

    await vi.waitFor(async () => {
      const run = await request(server).get('/api/runs/run1').expect(200)
      expect(run.body.data.clips[0]).toMatchObject({ editing: 'editing', rendering: true })
    })
    const project = (await request(server).get(`${clip}/project`)).body.data
    await request(server).post(`${clip}/render`).send({ project }).expect(409)
    release()
    await vi.waitFor(async () => {
      const run = await request(server).get('/api/runs/run1').expect(200)
      expect(run.body.data.clips[0]).toMatchObject({ editing: null, rendering: false })
    })
  })

  it('a rejected clip is not edited', async () => {
    await request(app()).patch(clip).send({ status: 'rejected' }).expect(200)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(renderProject).not.toHaveBeenCalled()
  })

  it('without the house style, approving only records the decision', async () => {
    await request(app(false)).patch(clip).send({ status: 'approved' }).expect(200)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(renderProject).not.toHaveBeenCalled()
  })
})
