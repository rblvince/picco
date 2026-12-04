import { useEffect, useState } from 'react'
import { withCues } from '../../../../src/core/edl/sound.ts'
import type { ClipProject } from '../../lib/api.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { proposeSounds, soundSummary } from '../../lib/editor/sound.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { Button, ErrorNote } from '../ui.tsx'

type Props = {
  readonly project: ClipProject
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly disabled: boolean
}

/** Sound design (spec M6): proposed in one undoable step, taken off in one. Heard in the render, not the preview. */
export function SoundPanel({ project, history, disabled }: Props) {
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => setMessage(null), [project])

  const apply = (update: (current: ClipProject) => ClipProject): void => {
    if (disabled) return
    const result = tryEdit(project, update)
    if (!result.ok) return setMessage(result.message)
    setMessage(null)
    if (result.project !== project) history.apply(() => result.project)
  }

  const hasCues = (project.audio.cues ?? []).length > 0
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button tone="neutral" size="sm" disabled={disabled} onClick={() => apply(proposeSounds)}>
            {hasCues ? 'Riproponi suoni' : 'Proponi suoni'}
          </Button>
          {/* Always rendered: a button vanishing under the click would drop keyboard focus to the page. */}
          <Button tone="quiet" size="sm" disabled={disabled || !hasCues} aria-label="Togli i suoni" onClick={() => apply((p) => withCues(p, []))}>
            Togli
          </Button>
        </div>
        <p role="status" className="font-mono text-xs text-ink-3 tabular-nums">{soundSummary(project)}</p>
      </div>
      {message && <ErrorNote>{message}</ErrorNote>}
    </div>
  )
}
