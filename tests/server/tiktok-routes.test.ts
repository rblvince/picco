import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/server/app.ts'
import { HttpError } from '../../src/server/errors.ts'
import type { JobManager } from '../../src/server/jobs.ts'
import type { Publisher, PublishJob } from '../../src/server/publisher.ts'
import type { TikTokService } from '../../src/server/tiktok-service.ts'

const jobs: JobManager = { start: vi.fn(), get: vi.fn(() => null), list: vi.fn(() => []) }

const publishJob: PublishJob = {
  id: 'p1',
  runId: 'run1',
  rank: 1,
  state: 'uploading',
  publishId: null,
  caption: 'caption',
  error: null,
  startedAt: '2026-11-30T18:00:00.000Z',
  finishedAt: null,
}

function fakeService(overrides: Partial<TikTokService> = {}): TikTokService {
  return {
    status: vi.fn(async () => ({ connected: true, user: { displayName: 'Picco', avatarUrl: null } })),
    startConnect: vi.fn(() => 'https://www.tiktok.com/v2/auth/authorize/?state=s'),
    finishConnect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    accessToken: vi.fn(async () => 'act'),
    ...overrides,
  }
}

function fakePublisher(): Publisher {
  return {
    start: vi.fn(async () => publishJob),
    get: vi.fn((id: string) => (id === 'p1' ? publishJob : null)),
    list: vi.fn(() => [publishJob]),
  }
}

function setup(service = fakeService(), publisher = fakePublisher()) {
  const app = createApp({ outputRoot: '/nonexistent', jobs, render: vi.fn(), tiktok: { service, publisher }, logError: () => {} })
  return { app, service, publisher }
}

describe('TikTok routes', () => {
  it('reports configured status', async () => {
    const { app } = setup()
    const res = await request(app).get('/api/tiktok/status').expect(200)
    expect(res.body.data).toEqual({ configured: true, connected: true, user: { displayName: 'Picco', avatarUrl: null } })
  })

  it('reports unconfigured status and refuses actions without credentials', async () => {
    const app = createApp({ outputRoot: '/nonexistent', jobs, render: vi.fn() })
    const res = await request(app).get('/api/tiktok/status').expect(200)
    expect(res.body.data).toEqual({ configured: false, connected: false, user: null })
    const refused = await request(app).post('/api/tiktok/connect').send({}).expect(503)
    expect(refused.body.error).toMatch(/TIKTOK_CLIENT_KEY/)
  })

  it('returns the authorize URL and disconnects', async () => {
    const { app, service } = setup()
    const res = await request(app).post('/api/tiktok/connect').send({}).expect(200)
    expect(res.body.data.url).toMatch(/^https:\/\/www\.tiktok\.com\//)
    await request(app).post('/api/tiktok/disconnect').send({}).expect(200)
    expect(service.disconnect).toHaveBeenCalled()
  })

  it('starts a publish and exposes its progress', async () => {
    const { app, publisher } = setup()
    const res = await request(app).post('/api/runs/run1/clips/1/publish').send({}).expect(202)
    expect(res.body.data.id).toBe('p1')
    expect(publisher.start).toHaveBeenCalledWith('run1', 1)
    await request(app).get('/api/publish').expect(200)
    await request(app).get('/api/publish/p1').expect(200)
    await request(app).get('/api/publish/nope').expect(404)
    await request(app).post('/api/runs/run1/clips/abc/publish').send({}).expect(400)
  })

  it('completes the OAuth callback with a fixed HTML page', async () => {
    const { app, service } = setup()
    const res = await request(app).get('/auth/tiktok/callback/?code=c1&state=s1').expect(200)
    expect(res.type).toBe('text/html')
    expect(res.text).toMatch(/collegato/i)
    expect(service.finishConnect).toHaveBeenCalledWith('s1', 'c1')
  })

  it('never reflects TikTok error text in the callback page', async () => {
    const { app, service } = setup()
    const res = await request(app)
      .get('/auth/tiktok/callback/')
      .query({ error: 'access_denied', error_description: '<script>alert(1)</script>' })
      .expect(400)
    expect(res.text).not.toMatch(/<script>alert/)
    expect(service.finishConnect).not.toHaveBeenCalled()
  })

  it('shows a failure page when the exchange fails', async () => {
    const service = fakeService({
      finishConnect: vi.fn(async () => {
        throw new HttpError(400, 'Sessione di collegamento scaduta o non valida')
      }),
    })
    const { app } = setup(service)
    const res = await request(app).get('/auth/tiktok/callback/?code=c&state=bad').expect(400)
    expect(res.type).toBe('text/html')
    expect(res.text).toMatch(/scaduta o non valida/)
  })
})
