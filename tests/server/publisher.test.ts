import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '../../src/server/errors.ts'
import { createPublisher, fileVideoSource, type PublishJob } from '../../src/server/publisher.ts'
import { updateClipEdit } from '../../src/server/runs.ts'
import { apiOk, fakeFetch, json } from '../tiktok/fake-fetch.ts'
import { makeRun } from './helpers.ts'

const initOk = () => apiOk({ publish_id: 'v_inbox_1', upload_url: 'https://open-upload.tiktokapis.com/upload/?id=1' })
const status = (value: string, failReason?: string) => apiOk({ status: value, ...(failReason && { fail_reason: failReason }) })

describe('publisher', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-publish-'))
    await makeRun(root, 'run1')
    await updateClipEdit(root, 'run1', 1, { status: 'approved', subtitles: true })
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  function setup(responses: Response[], options: { accessToken?: () => Promise<string>; maxPolls?: number; onSettled?: (job: PublishJob) => void } = {}) {
    const fetch = fakeFetch(...responses)
    const sleep = vi.fn(async () => {})
    const publisher = createPublisher({
      outputRoot: root,
      accessToken: options.accessToken ?? (async () => 'act.abc'),
      http: { fetch, now: () => Date.UTC(2026, 10, 30, 18, 0, 0) },
      sleep,
      pollIntervalMs: 5000,
      maxPolls: options.maxPolls ?? 5,
      logError: () => {},
      ...(options.onSettled && { onSettled: options.onSettled }),
    })
    return { publisher, fetch, sleep }
  }

  const settled = async (publisher: ReturnType<typeof setup>['publisher'], id: string): Promise<PublishJob> => {
    await vi.waitFor(() => {
      const state = publisher.get(id)?.state
      if (state === 'uploading' || state === 'processing') throw new Error('still running')
    })
    return publisher.get(id) as PublishJob
  }

  it('uploads an approved clip and waits until it reaches the TikTok inbox', async () => {
    const { publisher, fetch, sleep } = setup([
      initOk(),
      new Response(null, { status: 201 }),
      status('PROCESSING_UPLOAD'),
      status('SEND_TO_USER_INBOX'),
    ])

    const job = await publisher.start('run1', 1)
    expect(job).toMatchObject({ runId: 'run1', rank: 1, state: 'uploading', error: null })
    expect(job.caption).toMatch(/#twitchitalia/)

    const done = await settled(publisher, job.id)
    expect(done).toMatchObject({ state: 'inbox', publishId: 'v_inbox_1', error: null })
    expect(done.finishedAt).not.toBeNull()
    expect(fetch.calls.map((c) => c.init.method)).toEqual(['POST', 'PUT', 'POST', 'POST'])
    expect(sleep).toHaveBeenCalledWith(5000)
  })

  it('reports the TikTok fail reason', async () => {
    const { publisher } = setup([initOk(), new Response(null, { status: 201 }), status('FAILED', 'file_format_check_failed')])
    const job = await publisher.start('run1', 1)
    expect(await settled(publisher, job.id)).toMatchObject({ state: 'failed', error: expect.stringMatching(/file_format_check_failed/) })
  })

  it('gives up after the maximum number of polls', async () => {
    const { publisher } = setup([initOk(), new Response(null, { status: 201 }), status('PROCESSING_UPLOAD'), status('PROCESSING_UPLOAD')], {
      maxPolls: 2,
    })
    const job = await publisher.start('run1', 1)
    expect(await settled(publisher, job.id)).toMatchObject({ state: 'failed', error: expect.stringMatching(/inbox/) })
  })

  it('marks the job failed when the upload is refused', async () => {
    const { publisher } = setup([
      json({ data: {}, error: { code: 'spam_risk_too_many_pending_share', message: 'too many' } }, 403),
    ])
    const job = await publisher.start('run1', 1)
    expect(await settled(publisher, job.id)).toMatchObject({
      state: 'failed',
      publishId: null,
      error: expect.stringMatching(/troppe bozze in attesa.*spam_risk_too_many_pending_share/s),
    })
  })

  it('reports every finished send, success or failure, to the caller', async () => {
    const onSettled = vi.fn()
    const { publisher } = setup(
      [initOk(), new Response(null, { status: 201 }), status('SEND_TO_USER_INBOX')],
      { onSettled },
    )
    const job = await publisher.start('run1', 1)
    await settled(publisher, job.id)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ id: job.id, state: 'inbox', publishId: 'v_inbox_1' }))

    const failing = vi.fn()
    const refused = setup([json({ data: {}, error: { code: 'access_token_invalid', message: 'x' } }, 401)], { onSettled: failing })
    const second = await refused.publisher.start('run1', 1)
    await settled(refused.publisher, second.id)
    expect(failing).toHaveBeenCalledWith(expect.objectContaining({ state: 'failed', error: expect.stringMatching(/ricollega/) }))
  })

  it('only sends approved clips that exist', async () => {
    const { publisher } = setup([])
    await expect(publisher.start('run1', 2)).rejects.toMatchObject({ status: 409 })
    await expect(publisher.start('run1', 42)).rejects.toMatchObject({ status: 404 })
    await expect(publisher.start('nope', 1)).rejects.toMatchObject({ status: 404 })
  })

  it('refuses a clip rendered without subtitles', async () => {
    await updateClipEdit(root, 'run1', 1, { subtitles: false })
    const { publisher, fetch } = setup([])
    await expect(publisher.start('run1', 1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/sottotitoli/) })
    expect(fetch.calls).toHaveLength(0)
  })

  it('sends the caption saved for the clip instead of the default one', async () => {
    await updateClipEdit(root, 'run1', 1, { caption: 'Che reazione 😂\n#twitchitalia' })
    const { publisher } = setup([initOk(), new Response(null, { status: 201 }), status('SEND_TO_USER_INBOX')])
    const job = await publisher.start('run1', 1)
    expect(job.caption).toBe('Che reazione 😂\n#twitchitalia')
    await settled(publisher, job.id)
  })

  it('does not start when TikTok is not connected', async () => {
    const { publisher, fetch } = setup([], {
      accessToken: async () => {
        throw new HttpError(401, 'Account TikTok non collegato')
      },
    })
    await expect(publisher.start('run1', 1)).rejects.toMatchObject({ status: 401 })
    expect(publisher.list()).toEqual([])
    expect(fetch.calls).toHaveLength(0)
  })

  it('refuses a second start that races the first', async () => {
    const { publisher } = setup([initOk(), new Response(null, { status: 201 }), status('SEND_TO_USER_INBOX')])
    const results = await Promise.allSettled([publisher.start('run1', 1), publisher.start('run1', 1)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const started = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<PublishJob>
    await settled(publisher, started.value.id)
  })

  it('sends one clip at a time', async () => {
    const { publisher } = setup([initOk(), new Response(null, { status: 201 }), status('SEND_TO_USER_INBOX')])
    const first = await publisher.start('run1', 1)
    await expect(publisher.start('run1', 1)).rejects.toMatchObject({ status: 409 })
    await settled(publisher, first.id)
    expect(publisher.list().map((j) => j.id)).toEqual([first.id])
    expect(publisher.get('unknown')).toBeNull()
  })
})

describe('fileVideoSource', () => {
  it('reads inclusive byte ranges from disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'picco-video-'))
    try {
      const { writeFile } = await import('node:fs/promises')
      const file = join(dir, 'clip.mp4')
      await writeFile(file, '0123456789')
      const source = await fileVideoSource(file)
      expect(source.size).toBe(10)
      expect(Buffer.from(await source.readRange(2, 5)).toString()).toBe('2345')
      await expect(source.readRange(8, 20)).rejects.toThrow(/short read/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
