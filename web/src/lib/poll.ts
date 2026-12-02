export interface PollOptions<T> {
  readonly fetch: () => Promise<T>
  readonly onData: (data: T) => void
  /** Consecutive failed requests; 0 after a success. */
  readonly onFailures: (count: number) => void
  /** Bumped by every local change: an answer requested before the bump is stale and dropped. */
  readonly generation: () => number
  readonly intervalMs: number
}

/**
 * Polls with one request in flight at most: the next one is scheduled only after the previous answer.
 * Returns a stop function; answers arriving after it are ignored.
 */
export function startPoll<T>({ fetch, onData, onFailures, generation, intervalMs }: PollOptions<T>): () => void {
  let active = true
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const tick = async (): Promise<void> => {
    const requestedAt = generation()
    try {
      const data = await fetch()
      if (!active) return
      failures = 0
      onFailures(0)
      if (generation() === requestedAt) onData(data)
    } catch {
      if (!active) return
      failures += 1
      onFailures(failures)
    }
    if (active) timer = setTimeout(tick, intervalMs)
  }

  timer = setTimeout(tick, intervalMs)
  return () => {
    active = false
    clearTimeout(timer)
  }
}
