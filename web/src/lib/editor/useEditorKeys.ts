import { useEffect, useRef } from 'react'
import { blade, rippleDelete, setRange } from '../../../../src/core/edl/ops.ts'
import type { Span } from '../../../../src/core/edl/types.ts'
import { editorAction, frameStep, segmentAt, type EditorAction } from './timeline.ts'
import type { Transport } from './transport.ts'
import type { ProjectHistory } from './useProjectHistory.ts'

/** Typing targets keep every key; buttons keep Space and Enter, which press them. */
const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const PRESSING = new Set(['Space', 'Enter'])

function ownsKey(event: KeyboardEvent): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || TYPING.has(target.tagName)) return true
  return target.tagName === 'BUTTON' && PRESSING.has(event.code)
}

export interface EditorKeyTargets {
  readonly history: ProjectHistory
  readonly transport: Transport
  /** The segment Canc removes; null means the one under the playhead. */
  readonly selected: Span | null
  readonly onRipple: () => void
  readonly locked: boolean
  readonly onPrev: (() => void) | null
  readonly onNext: (() => void) | null
}

/** Applies one editing key. A key held down repeats only the moves (steps), never a toggle or a clip change. */
function run(action: EditorAction, targets: EditorKeyTargets, repeat: boolean): void {
  const { history, transport, locked } = targets
  const vod = transport.vod()
  const edit = (update: Parameters<ProjectHistory['apply']>[0]): void => {
    if (!locked) history.apply(update)
  }
  switch (action.kind) {
    case 'toggle':
      if (!repeat) transport.toggle()
      return
    case 'shuttle':
      if (!repeat) transport.shuttle(action.key)
      return
    case 'step':
      transport.stop()
      transport.seek(frameStep(history.project, vod, action.direction, action.big))
      return
    case 'in':
      edit((p) => setRange(p, { ...p.range, start: vod }))
      return
    case 'out':
      edit((p) => setRange(p, { ...p.range, end: vod }))
      return
    case 'blade':
      edit((p) => blade(p, vod))
      return
    case 'ripple': {
      const segment = targets.selected ?? segmentAt(history.project, vod)
      if (!segment) return
      targets.onRipple()
      edit((p) => rippleDelete(p, segment))
      return
    }
    case 'undo':
      if (!locked) history.undo()
      return
    case 'redo':
      if (!locked) history.redo()
      return
    case 'prevClip':
      if (!repeat) targets.onPrev?.()
      return
    case 'nextClip':
      if (!repeat) targets.onNext?.()
      return
  }
}

/**
 * The editing keys of spec §7.3 on the whole page. They listen in the capture phase and mark the event
 * handled, so the clip page's own J/K/arrows never see a key the editor used.
 */
export function useEditorKeys(targets: EditorKeyTargets): void {
  const latest = useRef(targets)
  useEffect(() => {
    latest.current = targets
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || ownsKey(event)) return
      const action = editorAction(event)
      if (!action) return
      run(action, latest.current, event.repeat)
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])
}
