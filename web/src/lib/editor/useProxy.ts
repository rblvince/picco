import { useEffect, useState } from 'react'
import { api, errorMessage, proxyUrl } from '../api.ts'

/** The first open of a clip encodes its proxy (about 5 s for 40 s of source): ask again at this pace. */
const PROXY_RETRY_MS = 2000

export type ProxyState =
  | { readonly kind: 'preparing' }
  | { readonly kind: 'ready'; readonly url: string }
  | { readonly kind: 'error'; readonly message: string }

/** The proxy URL once the server has it ready; asks again while it answers 409 (being encoded). */
export function useProxy(runId: string, rank: number): ProxyState {
  const [state, setState] = useState<ProxyState>({ kind: 'preparing' })

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    setState({ kind: 'preparing' })

    const check = async (): Promise<void> => {
      try {
        const status = await api.probeProxy(runId, rank, controller.signal)
        if (controller.signal.aborted) return
        if (status === 'ready') setState({ kind: 'ready', url: proxyUrl(runId, rank) })
        else timer = setTimeout(() => void check(), PROXY_RETRY_MS)
      } catch (reason: unknown) {
        if (!controller.signal.aborted) setState({ kind: 'error', message: errorMessage(reason) })
      }
    }
    void check()

    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [runId, rank])

  return state
}
