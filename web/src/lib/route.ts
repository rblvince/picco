export type Route = { readonly page: 'home' } | { readonly page: 'run'; readonly id: string }

const RUN_ROUTE = /^#\/runs\/([A-Za-z0-9][A-Za-z0-9_-]{0,79})$/

export function parseRoute(hash: string): Route {
  const match = RUN_ROUTE.exec(hash)
  return match?.[1] ? { page: 'run', id: match[1] } : { page: 'home' }
}

export const runHref = (id: string): string => `#/runs/${id}`
