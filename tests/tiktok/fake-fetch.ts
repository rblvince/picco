import { vi } from 'vitest'
import type { FetchFn } from '../../src/infra/tiktok/http.ts'

export interface RecordedCall {
  readonly url: string
  readonly init: RequestInit
}

/** Fake fetch that answers queued responses in order and records every call. */
export function fakeFetch(...responses: Response[]): FetchFn & { calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const queue = [...responses]
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init })
    const next = queue.shift()
    if (!next) throw new Error(`Unexpected fetch to ${String(url)}`)
    return next
  })
  return Object.assign(fn as unknown as FetchFn, { calls })
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export const apiOk = (data: unknown): Response => json({ data, error: { code: 'ok', message: '', log_id: 'log1' } })

export const formBody = (init: RequestInit): URLSearchParams => new URLSearchParams(String(init.body))
