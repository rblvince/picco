import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type ProjectFeature } from '../../src/server/app.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import { openProject, saveProject } from '../../src/server/projects.ts'
import { HttpError } from '../../src/server/errors.ts'
import { makeRun } from './helpers.ts'

const SOURCE = { width: 1920, height: 1080, fps: 30 }
const jobs = { start: vi.fn(), get: vi.fn(), list: vi.fn(() => []) } as unknown as JobManager

describe('project API', () => {
  let root: string
  let dir: string
  const render = vi.fn()
  const renderProject = vi.fn()
  const previewProject = vi.fn()
  const proxyPath = vi.fn()
  const speechOf = vi.fn()

  const projects = (): ProjectFeature => ({
    open: (id, rank) => openProject(root, id, rank, async () => SOURCE),
    save: (id, rank, body) => saveProject(root, id, rank, body),
    render: renderProject,
    preview: previewProject,
    proxy: proxyPath,
    speech: speechOf,
  })
  const app = () => createApp({ outputRoot: root, jobs, render, projects: projects() })
  const url = (tail: string) => `/api/runs/run1/clips/1/${tail}`

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-project-api-'))
    dir = await makeRun(root, 'run1')
    render.mockReset()
    renderProject.mockReset()
    previewProject.mockReset()
    proxyPath.mockReset()
    speechOf.mockReset()
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('GET migrates the legacy clip without saving it', async () => {
    const res = await request(app()).get(url('project')).expect(200)

    expect(res.body.data).toMatchObject({ version: 2, revision: 0, preset: 'blur' })
    expect(existsSync(join(dir, 'clip-01.project.json'))).toBe(false)
  })

  it('PUT saves with the next revision and refuses a stale one with 409', async () => {
    const project = (await request(app()).get(url('project'))).body.data

    const saved = await request(app()).put(url('project')).send(project).expect(200)
    expect(saved.body.data).toEqual({ revision: 1 })
    const stale = await request(app()).put(url('project')).send(project).expect(409)
    expect(stale.body.success).toBe(false)
    expect((await request(app()).get(url('project'))).body.data.revision).toBe(1)
  })

  it('PUT answers 400 with the path of an invalid field', async () => {
    const project = (await request(app()).get(url('project'))).body.data
    const res = await request(app()).put(url('project')).send({ ...project, audio: { gainDb: 99, muted: false } }).expect(400)
    expect(res.body.error).toMatch(/^audio\.gainDb: /)
  })

  it('accepts a project body up to 256 KB but not the rest of the API', async () => {
    const project = (await request(app()).get(url('project'))).body.data
    const padded = { ...project, padding: 'x'.repeat(100_000) }
    // parsed (then refused by the strict schema), not cut off by the body limit
    const res = await request(app()).put(url('project')).send(padded).expect(400)
    expect(res.body.error).not.toMatch(/too large/i)
    await request(app()).post('/api/jobs').send({ vod: 'x'.repeat(100_000) }).expect(413)
  })

  it('renders the new project body and still accepts the legacy body', async () => {
    renderProject.mockResolvedValue({ rank: 1 })
    render.mockResolvedValue({ rank: 1 })
    const project = (await request(app()).get(url('project'))).body.data

    await request(app()).post(url('render')).send({ project }).expect(200)
    expect(renderProject).toHaveBeenCalledWith('run1', 1, project)
    await request(app()).post(url('render')).send({ layout: { kind: 'blur' }, start: 0, end: 10 }).expect(200)
    expect(render).toHaveBeenCalledWith('run1', 1, expect.objectContaining({ layout: { kind: 'blur' }, start: 0, end: 10 }))
  })

  it('keeps one render per clip whatever the body', async () => {
    let finish = (): void => {}
    renderProject.mockReturnValue(new Promise((resolve) => (finish = () => resolve({ rank: 1 }))))
    const project = (await request(app()).get(url('project'))).body.data
    const server = app()

    const first = request(server).post(url('render')).send({ project }).then((res) => res)
    await vi.waitFor(() => expect(renderProject).toHaveBeenCalled())
    await request(server).post(url('render')).send({ layout: { kind: 'blur' }, start: 0, end: 10 }).expect(409)
    finish()
    expect((await first).status).toBe(200)
  })

  it('previews a project at an output second, within the same parallel cap', async () => {
    previewProject.mockResolvedValue(Buffer.from('jpeg'))
    const project = (await request(app()).get(url('project'))).body.data

    const res = await request(app()).post(url('preview')).send({ project, at: 2 }).expect(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(previewProject).toHaveBeenCalledWith('run1', 1, { project, at: 2 })
    await request(app()).post(url('preview')).send({ project, at: -1 }).expect(400)
  })

  it('serves the proxy with Range support and 409 while it is being encoded', async () => {
    const proxy = join(dir, 'clip-01.proxy.mp4')
    await writeFile(proxy, '0123456789')
    proxyPath.mockResolvedValue(proxy)

    const part = await request(app()).get(url('proxy')).set('Range', 'bytes=2-5').expect(206)
    expect(part.headers['content-type']).toBe('video/mp4')
    expect(part.headers['content-range']).toBe('bytes 2-5/10')
    expect(proxyPath).toHaveBeenCalledWith('run1', 1)

    proxyPath.mockRejectedValue(new HttpError(409, 'The proxy of clip 1 is being prepared, try again in a moment'))
    const busy = await request(app()).get(url('proxy')).expect(409)
    expect(busy.body.error).toMatch(/being prepared/)
  })

  it('serves the speech of a clip for the rough cut, and says when whisper is missing', async () => {
    const speech = { map: { words: [], pauses: [], sentenceStarts: [] }, reactionAt: 12, peakAt: 14 }
    speechOf.mockResolvedValue(speech)
    const res = await request(app()).get(url('speech')).expect(200)
    expect(res.body.data).toEqual(speech)
    expect(speechOf).toHaveBeenCalledWith('run1', 1)

    speechOf.mockRejectedValue(new HttpError(503, 'Speech unavailable: install whisper-cpp'))
    expect((await request(app()).get(url('speech')).expect(503)).body.error).toMatch(/whisper/)
  })

  it('answers 503 for project routes when the feature is not wired', async () => {
    const bare = createApp({ outputRoot: root, jobs, render, logError: () => {} })
    await request(bare).get(url('project')).expect(503)
    await request(bare).get(url('proxy')).expect(503)
    await request(bare).get(url('speech')).expect(503)
  })
})
