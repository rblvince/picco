import { z } from 'zod'
import { readJson, shortDetail, TikTokError, type HttpDeps } from './http.ts'

const API = 'https://open.tiktokapis.com/v2'
const MB = 1024 * 1024
/** TikTok accepts a whole-file upload up to 64MB; beyond that, chunks of 5-64MB. */
const MAX_SINGLE_UPLOAD = 64 * MB
const CHUNK_SIZE = 10 * MB
const UPLOAD_HOST_SUFFIX = '.tiktokapis.com'

export interface ByteRange {
  readonly start: number
  /** Inclusive. */
  readonly end: number
}

export interface VideoSource {
  readonly size: number
  readonly readRange: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>>
}

export interface PublishStatus {
  readonly status: string
  readonly failReason: string | null
}

export interface TikTokUser {
  readonly displayName: string
  readonly avatarUrl: string | null
}

/** Byte ranges to PUT; the remainder of the division is folded into the last chunk, as TikTok requires. */
export function chunkPlan(size: number): ByteRange[] {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Cannot upload an empty video')
  if (size <= MAX_SINGLE_UPLOAD) return [{ start: 0, end: size - 1 }]
  const count = Math.floor(size / CHUNK_SIZE)
  return Array.from({ length: count }, (_, i) => ({
    start: i * CHUNK_SIZE,
    end: i === count - 1 ? size - 1 : (i + 1) * CHUNK_SIZE - 1,
  }))
}

const envelopeErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string().optional() }),
})

async function apiCall<T>(
  accessToken: string,
  request: { readonly path: string; readonly method: 'GET' | 'POST'; readonly body?: unknown },
  schema: z.ZodType<T>,
  deps: HttpDeps,
): Promise<T> {
  const response = await deps.fetch(`${API}${request.path}`, {
    method: request.method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    ...(request.body !== undefined && { body: JSON.stringify(request.body) }),
  })
  const body = await readJson(response)
  const envelope = envelopeErrorSchema.safeParse(body)
  if (envelope.success && envelope.data.error.code !== 'ok') {
    throw new TikTokError(envelope.data.error.code, response.status, shortDetail(envelope.data.error.message))
  }
  if (!response.ok) throw new TikTokError(`http_${response.status}`, response.status)
  const parsed = z.object({ data: schema }).safeParse(body)
  if (!parsed.success) throw new TikTokError('bad_response', response.status, 'unexpected response shape')
  return parsed.data.data
}

const initSchema = z.object({ publish_id: z.string().min(1), upload_url: z.url() })

function assertTikTokUploadUrl(raw: string): void {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !url.hostname.endsWith(UPLOAD_HOST_SUFFIX)) {
    throw new TikTokError('bad_response', 200, 'upload URL outside TikTok')
  }
}

/** Uploads the video to the creator's TikTok inbox as a draft. Returns the publish id. */
export async function uploadDraft(accessToken: string, video: VideoSource, deps: HttpDeps): Promise<string> {
  const plan = chunkPlan(video.size)
  const first = plan[0] as ByteRange
  const init = await apiCall(
    accessToken,
    {
      path: '/post/publish/inbox/video/init/',
      method: 'POST',
      body: {
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: video.size,
          chunk_size: first.end - first.start + 1,
          total_chunk_count: plan.length,
        },
      },
    },
    initSchema,
    deps,
  )
  assertTikTokUploadUrl(init.upload_url)

  for (const range of plan) {
    const bytes = await video.readRange(range.start, range.end)
    const response = await deps.fetch(init.upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(range.end - range.start + 1),
        'Content-Range': `bytes ${range.start}-${range.end}/${video.size}`,
      },
      body: bytes,
    })
    if (!response.ok) throw new TikTokError('upload_failed', response.status, `chunk at byte ${range.start}`)
  }
  return init.publish_id
}

const statusSchema = z.object({ status: z.string(), fail_reason: z.string().optional() })

export async function fetchPublishStatus(accessToken: string, publishId: string, deps: HttpDeps): Promise<PublishStatus> {
  const data = await apiCall(
    accessToken,
    { path: '/post/publish/status/fetch/', method: 'POST', body: { publish_id: publishId } },
    statusSchema,
    deps,
  )
  return { status: data.status, failReason: data.fail_reason ?? null }
}

const userSchema = z.object({
  user: z.object({ display_name: z.string(), avatar_url: z.string().optional() }),
})

export async function fetchUserInfo(accessToken: string, deps: HttpDeps): Promise<TikTokUser> {
  const fields = new URLSearchParams({ fields: 'open_id,display_name,avatar_url' })
  const data = await apiCall(accessToken, { path: `/user/info/?${fields.toString()}`, method: 'GET' }, userSchema, deps)
  return { displayName: data.user.display_name, avatarUrl: data.user.avatar_url ?? null }
}
