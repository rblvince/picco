export type Route =
  | { readonly page: 'home' }
  | { readonly page: 'library' }
  | { readonly page: 'run'; readonly id: string; readonly clip: number | null }

export const LIBRARY_HASH = '#/libreria'

const RUN_ROUTE = /^#\/runs\/([A-Za-z0-9][A-Za-z0-9_-]{0,79})(?:\/clips\/([1-9]\d{0,3}))?$/

export function parseRoute(hash: string): Route {
  if (hash === LIBRARY_HASH) return { page: 'library' }
  const match = RUN_ROUTE.exec(hash)
  if (!match?.[1]) return { page: 'home' }
  return { page: 'run', id: match[1], clip: match[2] ? Number(match[2]) : null }
}

export const runHref = (id: string): string => `#/runs/${id}`

export const clipHref = (id: string, rank: number): string => `#/runs/${id}/clips/${rank}`
