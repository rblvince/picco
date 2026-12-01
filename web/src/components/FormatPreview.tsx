import { useEffect, useRef, useState } from 'react'
import { api, errorMessage, type VerticalLayoutInput } from '../lib/api.ts'
import { PREVIEW_DELAY_MS } from '../lib/preview.ts'

interface FormatPreviewProps {
  readonly runId: string
  readonly rank: number
  readonly layout: VerticalLayoutInput
  /** Seconds into the horizontal source. */
  readonly at: number
}

type State = { readonly url: string | null; readonly loading: boolean; readonly error: string | null }

/** A real 9:16 frame rendered by the server with the same filter as the final video (subtitles excepted). */
export function FormatPreview({ runId, rank, layout, at }: FormatPreviewProps) {
  const [state, setState] = useState<State>({ url: null, loading: true, error: null })
  const shown = useRef<string | null>(null)
  const key = JSON.stringify(layout)

  /** The frame on screen stays until the next one arrives, so a new request never blanks it. */
  const show = (url: string | null) => {
    if (shown.current) URL.revokeObjectURL(shown.current)
    shown.current = url
  }

  useEffect(() => () => show(null), [])

  useEffect(() => {
    const controller = new AbortController()
    setState((current) => ({ ...current, loading: true, error: null }))
    const timer = setTimeout(() => {
      api
        .preview(runId, rank, { layout: JSON.parse(key) as VerticalLayoutInput, at }, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return
          const url = URL.createObjectURL(blob)
          show(url)
          setState({ url, loading: false, error: null })
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return
          show(null)
          setState({ url: null, loading: false, error: errorMessage(reason) })
        })
    }, PREVIEW_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [runId, rank, key, at])

  return (
    <figure className="space-y-1.5">
      <div aria-busy={state.loading} className="relative grid aspect-[9/16] w-36 place-items-center overflow-hidden rounded-[4px] bg-black">
        {state.url && <img src={state.url} alt="Anteprima del formato al momento del picco" className={`size-full object-cover transition-opacity ${state.loading ? 'opacity-50' : ''}`} />}
        {!state.url && !state.error && <span className="text-xs text-ink-3">Anteprima…</span>}
        {state.error && <span className="p-2 text-center text-xs text-ink-3">{state.error}</span>}
      </div>
      <figcaption className="text-xs text-ink-3">Fotogramma del picco. Karaoke e movimento (zoom) si vedono nel render.</figcaption>
    </figure>
  )
}
