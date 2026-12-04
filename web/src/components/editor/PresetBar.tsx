import { useState } from 'react'
import { keptSpansOf } from '../../../../src/core/edl/evaluate.ts'
import { applyClassic, applyPreset, chatRatio, EDITOR_PRESETS, focusTooSoft, presetCam, type EditorPreset } from '../../../../src/core/edl/presets.ts'
import { extentOf } from '../../../../src/core/edl/segments.ts'
import type { ClipProject } from '../../../../src/core/edl/types.ts'
import { heatInSpans } from '../../../../src/core/signature.ts'
import type { Layout } from '../../../../src/infra/vertical.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import type { ChatActivity } from '../../lib/editor/timeline.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { LAYOUT_LABELS } from '../../lib/labels.ts'
import { Button, ErrorNote } from '../ui.tsx'

type Props = {
  readonly project: ClipProject
  readonly history: ProjectHistory
  /** The clip's layout from the old review screen: its cam region feeds the cam presets. */
  readonly layout: Layout | null
  readonly chat: ChatActivity
  readonly disabled: boolean
}

const PRESET_LABELS: Readonly<Record<EditorPreset, string>> = { split: 'Split', cinema: 'Cinema', focus: 'Focus' }
const PRESET_HINTS: Readonly<Record<EditorPreset, string>> = {
  split: 'Cam sopra, gioco sotto, divisore giallo con il titolo.',
  cinema: 'Gioco 16:9 tra due fili gialli, calore della chat sotto.',
  focus: 'Cam a tutto schermo, il gioco entra in riquadro al picco.',
}
const CAM_PRESETS = new Set<ClipProject['preset']>(['split', 'focus'])
const PLAIN_CLASSICS = ['blur', 'blurzoom', 'crop', 'zoom'] as const
const CAM_CLASSICS = ['facecam', 'pip', 'reaction'] as const

/** Presets (spec §8): each one rebuilds the layers in a single undoable step; the edit is kept. */
export function PresetBar({ project, history, layout, chat, disabled }: Props) {
  const [message, setMessage] = useState<string | null>(null)
  const { region: cam, guessed } = presetCam(project, layout)
  const soft = focusTooSoft(cam, project.source)

  const apply = (update: (current: ClipProject) => ClipProject): void => {
    if (disabled) return
    const result = tryEdit(project, update)
    if (!result.ok) return setMessage(result.message)
    setMessage(null)
    if (result.project !== project) history.apply(() => result.project)
  }

  const preset = (id: EditorPreset): void =>
    apply((current) =>
      applyPreset(current, id, {
        cam,
        peakAt: chat.peakAt,
        heat: heatInSpans(chat.buckets, chat.bucketSeconds, keptSpansOf(current)),
        chatRatio: chatRatio(chat.buckets, extentOf(current)),
      }),
    )

  const classics: readonly Layout[] = [
    ...PLAIN_CLASSICS.map((kind) => ({ kind })),
    ...CAM_CLASSICS.map((kind) => ({ kind, cam })),
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Preset">
        {EDITOR_PRESETS.map((id) => (
          <Button
            key={id}
            tone={project.preset === id ? 'sign' : 'neutral'}
            size="sm"
            aria-pressed={project.preset === id}
            disabled={disabled}
            title={PRESET_HINTS[id]}
            onClick={() => preset(id)}
          >
            {PRESET_LABELS[id]}
          </Button>
        ))}
      </div>
      {guessed && CAM_PRESETS.has(project.preset) && (
        <p className="text-xs text-ink-2">Facecam stimata in alto a destra: trascina il riquadro «Cam» nel visore sorgente per allinearla.</p>
      )}
      {project.preset === 'focus' && soft && (
        <p className="text-xs text-ink-2">La facecam è piccola nella sorgente: a tutto schermo sarà morbida. Split la mostra più nitida.</p>
      )}
      <label className="flex items-center gap-2 text-xs text-ink-2">
        Classici
        <select
          value=""
          disabled={disabled}
          onChange={(event) => {
            const chosen = classics.find((candidate) => candidate.kind === event.target.value)
            if (chosen) apply((current) => applyClassic(current, chosen))
          }}
          className="min-w-0 flex-1 rounded-[4px] bg-hall-3 px-2 py-1 text-xs text-ink-2 outline-none focus-visible:ring-2 focus-visible:ring-sign"
        >
          <option value="" disabled>
            Scegli un formato…
          </option>
          {classics.map((candidate) => (
            <option key={candidate.kind} value={candidate.kind}>
              {LAYOUT_LABELS[candidate.kind]}
            </option>
          ))}
        </select>
      </label>
      {message && <ErrorNote>{message}</ErrorNote>}
    </div>
  )
}
