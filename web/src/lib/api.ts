import type { Job } from '../../../src/server/jobs.ts'
import type { PublishJob } from '../../../src/server/publisher.ts'
import type { RunClip, RunDetail, RunSummary } from '../../../src/server/runs.ts'
import type { Region } from './region.ts'

export type { Job, PublishJob, RunClip, RunDetail, RunSummary }

export interface TikTokStatus {
  readonly configured: boolean
  readonly connected: boolean
  readonly user: { readonly displayName: string; readonly avatarUrl: string | null } | null
}
export type ClipStatus = RunClip['status']
export type LayoutInput =
  | { readonly kind: 'blur' | 'blurzoom' | 'crop' | 'zoom' | 'none' }
  | { readonly kind: 'facecam' | 'pip' | 'reaction'; readonly cam: Region }

/** A 9:16 layout: everything but horizontal. */
export type VerticalLayoutInput = Exclude<LayoutInput, { readonly kind: 'none' }>

interface Envelope<T> {
  readonly success: boolean
  readonly data: T | null
  readonly error: string | null
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  let envelope: Envelope<T> | null = null
  try {
    envelope = (await response.json()) as Envelope<T>
  } catch {
    envelope = null
  }
  if (!response.ok || !envelope?.success) {
    throw new Error(envelope?.error ?? `Richiesta fallita (${response.status})`)
  }
  return envelope.data as T
}

const run = (id: string): string => `/runs/${encodeURIComponent(id)}`

/** JPEG still of a clip in a 9:16 layout, `at` seconds into its horizontal source. */
async function preview(id: string, rank: number, body: { layout: VerticalLayoutInput; at: number }, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`/api${run(id)}/clips/${rank}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal && { signal }),
  })
  if (response.ok) return response.blob()
  const envelope = (await response.json().catch(() => null)) as Envelope<null> | null
  throw new Error(envelope?.error ?? `Anteprima non disponibile (${response.status})`)
}

export const api = {
  listRuns: () => request<RunSummary[]>('/runs'),
  getRun: (id: string) => request<RunDetail>(run(id)),
  setStatus: (id: string, rank: number, status: ClipStatus) =>
    request<RunClip>(`${run(id)}/clips/${rank}`, 'PATCH', { status }),
  /** null restores the default caption. */
  setCaption: (id: string, rank: number, caption: string | null) =>
    request<RunClip>(`${run(id)}/clips/${rank}`, 'PATCH', { caption }),
  suggestCaptions: (id: string, rank: number) => request<string[]>(`${run(id)}/clips/${rank}/captions`, 'POST', {}),
  render: (id: string, rank: number, body: { layout: LayoutInput; start: number; end: number; subtitles: boolean; cuts: readonly { start: number; end: number }[] }) =>
    request<RunClip>(`${run(id)}/clips/${rank}/render`, 'POST', body),
  preview,
  listJobs: () => request<Job[]>('/jobs'),
  getJob: (id: string) => request<Job>(`/jobs/${encodeURIComponent(id)}`),
  startJob: (body: { vod: string; top: number; layout: LayoutInput }) => request<Job>('/jobs', 'POST', body),
  tiktokStatus: () => request<TikTokStatus>('/tiktok/status'),
  tiktokConnect: () => request<{ url: string }>('/tiktok/connect', 'POST', {}),
  tiktokDisconnect: () => request<TikTokStatus>('/tiktok/disconnect', 'POST', {}),
  publish: (id: string, rank: number) => request<PublishJob>(`${run(id)}/clips/${rank}/publish`, 'POST', {}),
  getPublish: (id: string) => request<PublishJob>(`/publish/${encodeURIComponent(id)}`),
  listPublish: () => request<PublishJob[]>('/publish'),
}

export const mediaUrl = (runId: string, file: string, version: number): string =>
  `/api${run(runId)}/media/${encodeURIComponent(file)}?v=${Math.round(version)}`

export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))
