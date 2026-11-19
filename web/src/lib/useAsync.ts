import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from './api.ts'

export interface AsyncState<T> {
  readonly data: T | null
  readonly error: string | null
  readonly loading: boolean
  readonly reload: () => void
}

/** Loads data on mount (and on reload), ignoring results that arrive after unmount. */
export function useAsync<T>(load: () => Promise<T>): AsyncState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    load().then(
      (value) => {
        if (!active) return
        setData(value)
        setError(null)
        setLoading(false)
      },
      (reason: unknown) => {
        if (!active) return
        setError(errorMessage(reason))
        setLoading(false)
      },
    )
    return () => {
      active = false
    }
    // load is read once per tick on purpose: callers pass inline closures
  }, [tick])

  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { data, error, loading, reload }
}
