export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export interface HttpDeps {
  readonly fetch: FetchFn
  readonly now: () => number
}

/** Error from the TikTok API. `code` is TikTok's error code; messages never carry secrets. */
export class TikTokError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, status: number, detail = '') {
    super(detail ? `TikTok: ${code} (${detail})` : `TikTok: ${code}`)
    this.name = 'TikTokError'
    this.code = code
    this.status = status
  }
}

const MAX_DETAIL = 200

/** Reads a JSON body; a non-JSON body becomes a TikTokError with the HTTP status only. */
export async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new TikTokError(`http_${response.status}`, response.status, 'unexpected non-JSON response')
  }
}

export const shortDetail = (text: unknown): string => (typeof text === 'string' ? text.slice(0, MAX_DETAIL) : '')
