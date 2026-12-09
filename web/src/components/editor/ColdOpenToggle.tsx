import { useEffect, useRef, useState } from 'react'
import { coldOpenOf, withoutColdOpen } from '../../../../src/core/edl/cold-open.ts'
import { errorMessage, type ClipProject } from '../../lib/api.ts'
import { openOnPeak } from '../../lib/editor/cold-open.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { speechOrNull } from '../../lib/editor/speech.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { ErrorNote } from '../ui.tsx'

type Props = {
  readonly runId: string
  readonly rank: number
  readonly peakAt: number
  readonly project: ClipProject
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly disabled: boolean
}

/** «Apri sul picco» (spec M4): the clip opens on its strongest moment, then plays from the top. One undoable edit. */
export function ColdOpenToggle({ runId, rank, peakAt, project, history, disabled }: Props) {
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

  const open = async (): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const speech = await speechOrNull(runId, rank)
      if (alive.current) commit((current) => openOnPeak(current, speech, peakAt))
    } catch (error: unknown) {
      if (alive.current) setMessage(errorMessage(error))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const checked = coldOpenOf(project) !== null
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          // While the speech is fetched the box already shows the choice, and holds it.
          checked={busy || checked}
          disabled={disabled || busy}
          aria-busy={busy}
          aria-describedby={`cold-open-status-${rank}`}
          onChange={(event) => {
            if (event.target.checked) void open()
            else commit(withoutColdOpen)
          }}
          className="mt-0.5 size-4 accent-(--color-sign)"
        />
        <span>Apri sul picco</span>
      </label>
      <p id={`cold-open-status-${rank}`} role="status" className="text-xs text-ink-3">
        {busy ? 'Cerco il picco: la prima volta la trascrizione richiede qualche minuto.' : ''}
      </p>
      {message && <ErrorNote>{message}</ErrorNote>}
    </div>
  )
}
