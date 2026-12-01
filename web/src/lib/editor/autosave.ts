/**
 * Debounced autosave of the editor project (spec §7.2). One save in flight at most, each sent with the revision
 * the server last returned; a conflict stops saving for good (the project changed in another tab and must be
 * reloaded, never overwritten), any other failure is retried on its own.
 */

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'conflict' | 'error'

export interface AutosaveOptions<T> {
  readonly save: (value: T, revision: number) => Promise<{ readonly revision: number }>
  /** Revision of the value the editor opened. */
  readonly revision: number
  readonly delayMs: number
  readonly retryMs: number
  readonly isConflict: (error: unknown) => boolean
  readonly onStatus: (status: SaveStatus) => void
}

export interface Autosaver<T> {
  /** A new value to save once the edits pause. */
  readonly change: (value: T) => void
  /** Saves the pending value now and waits for it (clip switch, page close). */
  readonly flush: () => Promise<void>
  readonly stop: () => void
}

interface Pending<T> {
  readonly value: T
}

export function createAutosaver<T>({ save, revision, delayMs, retryMs, isConflict, onStatus }: AutosaveOptions<T>): Autosaver<T> {
  let active = true
  let conflicted = false
  let known = revision
  let pending: Pending<T> | null = null
  let inFlight: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const report = (status: SaveStatus): void => {
    if (active) onStatus(status)
  }

  const schedule = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void run(), ms)
  }

  /** Saves one value; true when a newer change arrived meanwhile and is due right away. */
  async function attempt(sent: Pending<T>): Promise<boolean> {
    try {
      known = (await save(sent.value, known)).revision
      if (!active) return false
      if (pending) return true
      report('saved')
    } catch (error: unknown) {
      if (!active) return false
      if (isConflict(error)) {
        conflicted = true
        pending = null
        report('conflict')
        return false
      }
      pending ??= sent
      report('error')
      schedule(retryMs)
    }
    return false
  }

  function run(): Promise<void> {
    if (inFlight) return inFlight
    const sent = pending
    if (!active || conflicted || !sent) return Promise.resolve()
    clearTimeout(timer)
    pending = null
    report('saving')
    inFlight = attempt(sent).then((again) => {
      inFlight = null
      return again ? run() : undefined
    })
    return inFlight
  }

  return {
    change(value) {
      if (!active || conflicted) return
      pending = { value }
      report('pending')
      if (!inFlight) schedule(delayMs)
    },
    async flush() {
      await inFlight
      await run()
    },
    stop() {
      active = false
      clearTimeout(timer)
    },
  }
}
