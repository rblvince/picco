import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, errorHandler } from '../../src/server/app.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import { HttpError } from '../../src/server/errors.ts'
import { makeRun } from './helpers.ts'

function fakeJobs(): JobManager {
  const job = {
    id: 'job1',
    runId: 'job1',
    vodId: '2001234567',
    status: 'running' as const,
    logs: [],
    error: null,
    startedAt: '2026-11-18T10:15:00.000Z',
    finishedAt: null,
  }
  return {
    start: vi.fn(() => job),
    get: vi.fn((id: string) => (id === 'job1' ? job : null)),
    list: vi.fn(() => [job]),
  }
}

describe('HTTP API', () => {
  let root: string
  let jobs: JobManager
  const render = vi.fn()

  const app = () => createApp({ outputRoot: root, jobs, render })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-app-'))
    jobs = fakeJobs()
    render.mockReset()
    await makeRun(root, 'run1')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('lists runs in the response envelope', async () => {
    const res = await request(app()).get('/api/runs').expect(200)

    expect(res.body).toMatchObject({ success: true, error: null })
    expect(res.body.data.map((r: { id: string }) => r.id)).toEqual(['run1'])
  })

  it('returns one run, 404 for unknown ones and 400 for path tricks', async () => {
    await request(app()).get('/api/runs/run1').expect(200)
    const missing = await request(app()).get('/api/runs/nope').expect(404)
    await request(app()).get('/api/runs/..%2F..%2Fetc').expect(400)

    expect(missing.body).toEqual({ success: false, data: null, error: 'Run nope not found' })
  })

  it('records a review decision', async () => {
    const res = await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'approved' }).expect(200)

    expect(res.body.data.status).toBe('approved')
  })

  it('validates review decisions', async () => {
    await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'published' }).expect(400)
    await request(app()).patch('/api/runs/run1/clips/abc').send({ status: 'approved' }).expect(400)
    await request(app()).patch('/api/runs/run1/clips/1').send({}).expect(400)
  })

  it('records why a clip was rejected, and forgets it when the clip is approved again', async () => {
    const rejected = await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'rejected', reasons: ['nothing-happens', 'weak-audio'] }).expect(200)
    expect(rejected.body.data.reasons).toEqual(['nothing-happens', 'weak-audio'])
    const approved = await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'approved' }).expect(200)
    expect(approved.body.data.reasons).toEqual([])
  })

  it('keeps the reasons when only the caption changes', async () => {
    await request(app()).patch('/api/runs/run1/clips/1').send({ status: 'rejected', reasons: ['duplicate'] }).expect(200)
    const res = await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'x' }).expect(200)
    expect(res.body.data.reasons).toEqual(['duplicate'])
  })

  it('validates reject reasons', async () => {
    const clip = '/api/runs/run1/clips/1'
    await request(app()).patch(clip).send({ status: 'approved', reasons: ['duplicate'] }).expect(400)
    await request(app()).patch(clip).send({ reasons: ['duplicate'] }).expect(400)
    await request(app()).patch(clip).send({ status: 'rejected', reasons: ['boring'] }).expect(400)
    await request(app()).patch(clip).send({ status: 'rejected', reasons: ['other', 'duplicate', 'off-topic', 'bad-video'] }).expect(400)
    const plain = await request(app()).patch(clip).send({ status: 'rejected' }).expect(200)
    expect(plain.body.data.reasons).toEqual([])
  })

  it('saves an edited caption, and clears it back to the default with null', async () => {
    const saved = await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'Che momento\n#twitchitalia' }).expect(200)
    expect(saved.body.data.caption).toBe('Che momento\n#twitchitalia')
    await request(app()).patch('/api/runs/run1/clips/1').send({ caption: 'x'.repeat(2201) }).expect(400)
    const cleared = await request(app()).patch('/api/runs/run1/clips/1').send({ caption: null }).expect(200)
    expect(cleared.body.data.caption).toBeNull()
  })

  it('proposes AI captions when configured, and explains how to configure it otherwise', async () => {
    const suggest = vi.fn(async () => ['uno', 'due', 'tre'])
    const withClaude = createApp({ outputRoot: root, jobs, render, captions: { suggest } })
    const res = await request(withClaude).post('/api/runs/run1/clips/1/captions').send({}).expect(200)
    expect(res.body.data).toEqual(['uno', 'due', 'tre'])
    expect(suggest).toHaveBeenCalledWith('run1', 1)

    const missing = await request(app()).post('/api/runs/run1/clips/1/captions').send({}).expect(503)
    expect(missing.body.error).toMatch(/GEMINI_API_KEY/)
  })

  it('requires JSON bodies on writes, so plain HTML forms cannot trigger them', async () => {
    await request(app())
      .patch('/api/runs/run1/clips/1')
      .set('Content-Type', 'text/plain')
      .send('{"status":"approved"}')
      .expect(415)
  })

  it('passes validated render requests to the renderer', async () => {
    render.mockResolvedValue({ rank: 1 })

    await request(app())
      .post('/api/runs/run1/clips/1/render')
      .send({ layout: { kind: 'facecam', cam: { x: 0.7, y: 0, width: 0.3, height: 0.3 } }, start: 10, end: 40 })
      .expect(200)

    expect(render).toHaveBeenCalledWith('run1', 1, {
      layout: { kind: 'facecam', cam: { x: 0.7, y: 0, width: 0.3, height: 0.3 } },
      start: 10,
      end: 40,
      subtitles: false,
      cuts: [],
    })
  })

  it('accepts the new layouts in render requests', async () => {
    render.mockResolvedValue({ rank: 1 })
    const cam = { x: 0.7, y: 0, width: 0.3, height: 0.3 }

    for (const layout of [{ kind: 'blurzoom' }, { kind: 'zoom' }, { kind: 'pip', cam }, { kind: 'reaction', cam }]) {
      await request(app()).post('/api/runs/run1/clips/1/render').send({ layout, start: 10, end: 40 }).expect(200)
    }
    await request(app()).post('/api/runs/run1/clips/1/render').send({ layout: { kind: 'pip' }, start: 10, end: 40 }).expect(400)
  })

  it('serves a JPEG preview of a validated 9:16 layout', async () => {
    const preview = vi.fn().mockResolvedValue(Buffer.from('jpeg-bytes'))
    const withPreview = createApp({ outputRoot: root, jobs, render, preview })

    const res = await request(withPreview).post('/api/runs/run1/clips/1/preview').send({ layout: { kind: 'zoom' }, at: 3 }).expect(200)

    expect(res.headers['content-type']).toMatch(/image\/jpeg/)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(preview).toHaveBeenCalledWith('run1', 1, { layout: { kind: 'zoom' }, at: 3 })
    await request(withPreview).post('/api/runs/run1/clips/1/preview').send({ layout: { kind: 'none' }, at: 3 }).expect(400)
    await request(withPreview).post('/api/runs/run1/clips/1/preview').send({ layout: { kind: 'zoom' }, at: -1 }).expect(400)
  })

  it('refuses previews beyond the parallel limit, so ffmpeg cannot pile up', async () => {
    const pending: Array<(image: Buffer) => void> = []
    const preview = vi.fn(() => new Promise<Buffer>((resolve) => pending.push(resolve)))
    const server = createApp({ outputRoot: root, jobs, render, preview })
    const ask = () => request(server).post('/api/runs/run1/clips/1/preview').send({ layout: { kind: 'blur' }, at: 1 })

    const running = [ask().then((res) => res), ask().then((res) => res)]
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
    const refused = await ask().expect(429)
    pending.forEach((resolve) => resolve(Buffer.from('jpeg')))
    await Promise.all(running)
    preview.mockResolvedValue(Buffer.from('jpeg'))
    await ask().expect(200)

    expect(refused.body.error).toMatch(/preview/i)
  })

  it('passes the subtitles flag through to the renderer', async () => {
    render.mockResolvedValue({ rank: 1 })

    await request(app())
      .post('/api/runs/run1/clips/1/render')
      .send({ layout: { kind: 'blur' }, start: 10, end: 40, subtitles: true, cuts: [] })
      .expect(200)

    expect(render).toHaveBeenCalledWith('run1', 1, { layout: { kind: 'blur' }, start: 10, end: 40, subtitles: true, cuts: [] })
  })

  it('refuses a second render of the same clip while the first is running', async () => {
    let finish: (value: unknown) => void = () => {}
    render.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const server = app()
    const body = { layout: { kind: 'blur' }, start: 10, end: 40 }

    const first = request(server).post('/api/runs/run1/clips/1/render').send(body).then((res) => res)
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1))
    const second = await request(server).post('/api/runs/run1/clips/1/render').send(body).expect(409)
    finish({ rank: 1 })
    await first

    expect(second.body.error).toBe('A render is already running for clip 1')
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('marks clips being rendered in the run detail, and clears the mark when the render fails', async () => {
    let fail: (reason: unknown) => void = () => {}
    render.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    const server = app()

    const done = request(server)
      .post('/api/runs/run1/clips/1/render')
      .send({ layout: { kind: 'blur' }, start: 10, end: 40 })
      .then((res) => res)
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1))
    const during = await request(server).get('/api/runs/run1').expect(200)
    fail(new HttpError(400, 'bad range'))
    await done
    const after = await request(server).get('/api/runs/run1').expect(200)

    expect(during.body.data.clips[0].rendering).toBe(true)
    expect(after.body.data.clips[0].rendering).toBe(false)
  })

  it('validates the cuts of a render request', async () => {
    render.mockResolvedValue({ rank: 1 })
    const body = { layout: { kind: 'blur' }, start: 10, end: 40 }
    await request(app()).post('/api/runs/run1/clips/1/render').send({ ...body, cuts: [{ start: 12, end: 15 }] })
    expect(render).toHaveBeenCalledWith('run1', 1, { ...body, subtitles: false, cuts: [{ start: 12, end: 15 }] })

    const backwards = await request(app()).post('/api/runs/run1/clips/1/render').send({ ...body, cuts: [{ start: 15, end: 12 }] })
    expect(backwards.status).toBe(400)
    const tooMany = Array.from({ length: 21 }, (_, i) => ({ start: 10 + i, end: 10.5 + i }))
    expect((await request(app()).post('/api/runs/run1/clips/1/render').send({ ...body, cuts: tooMany })).status).toBe(400)
  })

  it('maps layout none to a horizontal render and rejects regions outside the frame', async () => {
    render.mockResolvedValue({ rank: 1 })
    await request(app()).post('/api/runs/run1/clips/1/render').send({ layout: { kind: 'none' }, start: 1, end: 9 })
    expect(render).toHaveBeenCalledWith('run1', 1, { layout: null, start: 1, end: 9, subtitles: false, cuts: [] })

    await request(app())
      .post('/api/runs/run1/clips/1/render')
      .send({ layout: { kind: 'facecam', cam: { x: 0.9, y: 0, width: 0.3, height: 0.3 } }, start: 1, end: 9 })
      .expect(400)
  })

  it('starts a job from a Twitch URL', async () => {
    const res = await request(app())
      .post('/api/jobs')
      .send({ vod: 'https://www.twitch.tv/videos/2001234567', top: 3, layout: { kind: 'blur' } })
      .expect(202)

    expect(jobs.start).toHaveBeenCalledWith({ vodId: '2001234567', maxClips: 3, layout: { kind: 'blur' } })
    expect(res.body.data.id).toBe('job1')
  })

  it('rejects foreign VOD URLs and reports busy workers', async () => {
    await request(app()).post('/api/jobs').send({ vod: 'https://evil.example.com/videos/1' }).expect(400)

    vi.mocked(jobs.start).mockImplementation(() => {
      throw new HttpError(409, 'A job is already running')
    })
    await request(app()).post('/api/jobs').send({ vod: '2001234567' }).expect(409)
  })

  it('reports job status', async () => {
    await request(app()).get('/api/jobs').expect(200)
    await request(app()).get('/api/jobs/job1').expect(200)
    await request(app()).get('/api/jobs/zzz').expect(404)
  })

  it('streams clips with range support and refuses other files', async () => {
    const res = await request(app()).get('/api/runs/run1/media/clip-01.mp4').set('Range', 'bytes=0-3').expect(206)
    expect(res.headers['content-type']).toBe('video/mp4')

    await request(app()).get('/api/runs/run1/media/analysis.json').expect(404)
  })

  it('only answers to localhost, blocking DNS-rebinding pages', async () => {
    await request(app()).get('/api/runs').set('Host', 'evil.example.com').expect(403)
    await request(app()).get('/api/runs').set('Host', '127.0.0.1:5174').expect(200)
  })

  it('answers malformed JSON with 400 and hides unexpected failures behind a logged 500', async () => {
    const logError = vi.fn()
    const withLog = createApp({ outputRoot: root, jobs, render, logError })
    await request(withLog)
      .patch('/api/runs/run1/clips/1')
      .set('Content-Type', 'application/json')
      .send('{"status":')
      .expect(400)

    render.mockRejectedValue(new Error('ffmpeg failed with exit code 1'))
    const res = await request(withLog)
      .post('/api/runs/run1/clips/1/render')
      .send({ layout: { kind: 'crop' }, start: 1, end: 9 })
      .expect(500)

    expect(res.body.error).toBe('Internal server error: see the server log')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('leaves a response already under way alone when the browser drops the request', () => {
    const json = vi.fn()
    const next = vi.fn()
    const res = { headersSent: true, status: vi.fn(() => ({ json })), json }
    const aborted = Object.assign(new Error('Request aborted'), { status: 400 })

    errorHandler(vi.fn())(aborted, {} as never, res as never, next)

    expect(res.status).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(aborted)
  })

  it('logs server-side HTTP errors such as a corrupt review file', async () => {
    const logError = vi.fn()
    await writeFile(join(root, 'run1', 'review.json'), 'not json')

    const res = await request(createApp({ outputRoot: root, jobs, render, logError })).get('/api/runs/run1').expect(500)

    expect(res.body.error).toBe('Cannot read review of run run1')
    expect(String(res.body.error)).not.toContain(root)
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('serves the built web app with SPA fallback but keeps API 404s as JSON', async () => {
    const staticDir = join(root, 'web')
    await mkdir(staticDir)
    await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>Picco</title>')
    const withStatic = createApp({ outputRoot: root, jobs, render, staticDir })

    const page = await request(withStatic).get('/runs/run1').expect(200)
    expect(page.text).toContain('<title>Picco</title>')
    const api = await request(withStatic).get('/api/unknown').expect(404)
    expect(api.body.success).toBe(false)
  })
})
