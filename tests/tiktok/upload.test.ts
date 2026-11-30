import { describe, expect, it } from 'vitest'
import { TikTokError } from '../../src/infra/tiktok/http.ts'
import { chunkPlan, fetchPublishStatus, fetchUserInfo, uploadDraft } from '../../src/infra/tiktok/upload.ts'
import { apiOk, fakeFetch, json } from './fake-fetch.ts'

const MB = 1024 * 1024
const deps = (fetch: ReturnType<typeof fakeFetch>) => ({ fetch, now: () => 0 })

describe('chunkPlan', () => {
  it('sends small videos as a single chunk', () => {
    expect(chunkPlan(3 * MB)).toEqual([{ start: 0, end: 3 * MB - 1 }])
  })

  it('sends videos up to 64MB whole', () => {
    expect(chunkPlan(64 * MB)).toEqual([{ start: 0, end: 64 * MB - 1 }])
  })

  it('splits larger videos into 10MB chunks, folding the remainder into the last one', () => {
    const size = 75 * MB + 123
    const plan = chunkPlan(size)
    expect(plan).toHaveLength(7)
    expect(plan[0]).toEqual({ start: 0, end: 10 * MB - 1 })
    expect(plan[6]).toEqual({ start: 60 * MB, end: size - 1 })
  })

  it('rejects empty videos', () => {
    expect(() => chunkPlan(0)).toThrow(/empty/)
  })
})

describe('uploadDraft', () => {
  it('inits an inbox upload and PUTs every chunk with Content-Range', async () => {
    const size = 75 * MB
    const fetch = fakeFetch(
      apiOk({ publish_id: 'v_inbox_1', upload_url: 'https://open-upload.tiktokapis.com/upload/?id=1' }),
      ...Array.from({ length: 7 }, (_, i) => new Response(null, { status: i === 6 ? 201 : 206 })),
    )
    const reads: Array<[number, number]> = []
    const readRange = async (start: number, end: number) => {
      reads.push([start, end])
      return new Uint8Array(end - start + 1)
    }

    const publishId = await uploadDraft('act.abc', { size, readRange }, deps(fetch))

    expect(publishId).toBe('v_inbox_1')
    const [init, ...puts] = fetch.calls
    expect(init?.url).toBe('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/')
    expect(new Headers(init?.init.headers).get('Authorization')).toBe('Bearer act.abc')
    expect(JSON.parse(String(init?.init.body))).toEqual({
      source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: 10 * MB, total_chunk_count: 7 },
    })
    expect(puts).toHaveLength(7)
    const lastHeaders = new Headers(puts[6]?.init.headers)
    expect(puts[6]?.init.method).toBe('PUT')
    expect(lastHeaders.get('Content-Type')).toBe('video/mp4')
    expect(lastHeaders.get('Content-Range')).toBe(`bytes ${60 * MB}-${size - 1}/${size}`)
    expect(lastHeaders.get('Content-Length')).toBe(String(15 * MB))
    expect(lastHeaders.get('Authorization')).toBeNull()
    expect(reads).toHaveLength(7)
  })

  it('throws the TikTok error code when init is refused', async () => {
    const fetch = fakeFetch(
      json({ data: {}, error: { code: 'spam_risk_too_many_pending_share', message: 'Too many drafts', log_id: 'l' } }, 403),
    )
    const error = await uploadDraft('act', { size: MB, readRange: async () => new Uint8Array(MB) }, deps(fetch)).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(TikTokError)
    expect((error as TikTokError).code).toBe('spam_risk_too_many_pending_share')
  })

  it('fails when a chunk upload is rejected', async () => {
    const fetch = fakeFetch(
      apiOk({ publish_id: 'p', upload_url: 'https://open-upload.tiktokapis.com/u' }),
      new Response('bad range', { status: 416 }),
    )
    await expect(uploadDraft('act', { size: MB, readRange: async () => new Uint8Array(MB) }, deps(fetch))).rejects.toThrow(
      /upload_failed/,
    )
  })

  it('refuses an upload URL outside TikTok', async () => {
    const fetch = fakeFetch(apiOk({ publish_id: 'p', upload_url: 'https://evil.example.com/u' }))
    await expect(uploadDraft('act', { size: MB, readRange: async () => new Uint8Array(MB) }, deps(fetch))).rejects.toThrow(
      /upload URL/,
    )
  })
})

describe('fetchPublishStatus', () => {
  it('returns the status and fail reason', async () => {
    const fetch = fakeFetch(apiOk({ status: 'FAILED', fail_reason: 'file_format_check_failed' }))
    const status = await fetchPublishStatus('act', 'v_inbox_1', deps(fetch))
    expect(fetch.calls[0]?.url).toBe('https://open.tiktokapis.com/v2/post/publish/status/fetch/')
    expect(JSON.parse(String(fetch.calls[0]?.init.body))).toEqual({ publish_id: 'v_inbox_1' })
    expect(status).toEqual({ status: 'FAILED', failReason: 'file_format_check_failed' })
  })

  it('returns null fail reason while processing', async () => {
    const fetch = fakeFetch(apiOk({ status: 'SEND_TO_USER_INBOX' }))
    expect(await fetchPublishStatus('act', 'p', deps(fetch))).toEqual({ status: 'SEND_TO_USER_INBOX', failReason: null })
  })
})

describe('fetchUserInfo', () => {
  it('reads the display name and avatar of the connected account', async () => {
    const fetch = fakeFetch(apiOk({ user: { open_id: 'o', display_name: 'Picco Clip Twitch IT', avatar_url: 'https://p.tiktokcdn.com/a.jpg' } }))
    const user = await fetchUserInfo('act', deps(fetch))
    expect(fetch.calls[0]?.url).toBe('https://open.tiktokapis.com/v2/user/info/?fields=open_id%2Cdisplay_name%2Cavatar_url')
    expect(fetch.calls[0]?.init.method).toBe('GET')
    expect(user).toEqual({ displayName: 'Picco Clip Twitch IT', avatarUrl: 'https://p.tiktokcdn.com/a.jpg' })
  })

  it('maps an expired token to a TikTokError', async () => {
    const fetch = fakeFetch(json({ data: {}, error: { code: 'access_token_invalid', message: 'expired' } }, 401))
    await expect(fetchUserInfo('act', deps(fetch))).rejects.toThrow(/access_token_invalid/)
  })

  it('rejects a malformed success body', async () => {
    const fetch = fakeFetch(json({ nope: true }))
    await expect(fetchUserInfo('act', deps(fetch))).rejects.toThrow(/unexpected/)
  })
})
