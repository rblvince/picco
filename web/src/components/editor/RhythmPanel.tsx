import { useEffect, useState, useSyncExternalStore } from 'react'
import { emphasisNear, reactionFocusOf, withoutReactionFocus } from '../../../../src/core/edl/rhythm.ts'
import type { Layout } from '../../../../src/infra/vertical.ts'
import type { ClipProject } from '../../lib/api.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { emphasisAt, focusOnPeak } from '../../lib/editor/rhythm.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { formatPrecise } from '../../lib/format.ts'
import { Button, ErrorNote } from '../ui.tsx'

type Props = {
  readonly peakAt: number
  readonly layout: Layout | null
  readonly project: ClipProject
  readonly transport: Transport
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly disabled: boolean
}

/** Visual rhythm (spec M5): the reaction full frame on the peak, and punch-ins placed by hand. Each one undoable. */
export function RhythmPanel({ peakAt, layout, project, transport, history, disabled }: Props) {
  const [message, setMessage] = useState<string | null>(null)
  // Subscribed to a boolean, not the playhead: the panel re-renders only when the cursor crosses an emphasis.
  const onEmphasis = useSyncExternalStore(transport.subscribe, () => emphasisNear(project, transport.vod()) !== undefined)
  useEffect(() => setMessage(null), [project])

  const apply = (update: (current: ClipProject) => ClipProject): void => {
    if (disabled) return
    const result = tryEdit(project, update)
    if (!result.ok) return setMessage(result.message)
    setMessage(null)
    if (result.project !== project) history.apply(() => result.project)
  }

  const emphases = project.emphases ?? []
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          checked={reactionFocusOf(project) !== null}
          disabled={disabled}
          onChange={(event) => apply((p) => (event.target.checked ? focusOnPeak(p, layout, peakAt) : withoutReactionFocus(p)))}
          className="mt-0.5 size-4 accent-(--color-sign)"
        />
        <span>Reazione a tutto schermo sul picco</span>
      </label>
      <div className="flex items-center justify-between gap-3">
        <Button tone="neutral" size="sm" disabled={disabled} aria-pressed={onEmphasis} onClick={() => apply((p) => emphasisAt(p, transport.vod()))}>
          Enfasi qui
        </Button>
        <p className="font-mono text-xs text-ink-3 tabular-nums">
          {emphases.length === 0 ? 'Nessuna enfasi' : emphases.map((at) => formatPrecise(at - project.source.start)).join(' · ')}
        </p>
      </div>
      {message && <ErrorNote>{message}</ErrorNote>}
    </div>
  )
}
