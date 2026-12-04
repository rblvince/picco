import { useEffect, useRef, useState } from 'react'
import { errorMessage, type ClipProject } from '../../lib/api.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { closeLoop, openLoop } from '../../lib/editor/loop.ts'
import { speechOrNull } from '../../lib/editor/speech.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { ErrorNote } from '../ui.tsx'

type Props = {
  readonly runId: string
  readonly rank: number
  readonly project: ClipProject
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly disabled: boolean
}

/** «Chiudi il loop» (spec M8): the clip ends on a clean stop and wraps to its first line. One undoable edit. */
export function LoopToggle({ runId, rank, project, history, disabled }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const latest = useRef(project)
  const locked = useRef(disabled)
  const alive = useRef(true)
  useEffect(() => {
    latest.current = project
    setMessage(null)
  }, [project])
  useEffect(() => {
    locked.current = disabled
  }, [disabled])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const commit = (update: (current: ClipProject) => ClipProject): void => {
    // A transcription can take minutes: the editor may have locked (render, conflict) in the meantime.
    if (locked.current) return
    const result = tryEdit(latest.current, update)
    if (!result.ok) return setMessage(result.message)
    setMessage(null)
    if (result.project !== latest.current) history.apply(() => result.project)
  }

  const close = async (): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const speech = await speechOrNull(runId, rank)
      if (alive.current) commit((current) => closeLoop(current, speech))
    } catch (error: unknown) {
      if (alive.current) setMessage(errorMessage(error))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          // While the speech is fetched the box already shows the choice, and holds it.
          checked={busy || project.finish.loop}
          disabled={disabled || busy}
          aria-busy={busy}
          aria-describedby={`loop-status-${rank}`}
          onChange={(event) => {
            if (event.target.checked) void close()
            else commit(openLoop)
          }}
          className="mt-0.5 size-4 accent-(--color-sign)"
        />
        <span>Chiudi il loop</span>
      </label>
      <p id={`loop-status-${rank}`} role="status" className="text-xs text-ink-3">
        {busy ? 'Cerco l’ultima parola: la prima volta la trascrizione richiede qualche minuto.' : ''}
      </p>
      {message && <ErrorNote>{message}</ErrorNote>}
    </div>
  )
}
