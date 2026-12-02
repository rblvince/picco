import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { api, isConflict, type ClipProject } from '../api.ts'
import { createAutosaver, type Autosaver, type SaveStatus } from './autosave.ts'
import { historyReducer, initialHistory } from './history.ts'

/** Spec §7.2: one save a second after the edits pause; a failed save is retried after five. */
const AUTOSAVE_DELAY_MS = 1000
const AUTOSAVE_RETRY_MS = 5000

/** Saves still running for clips the editor has left, so reopening one waits for its last revision. */
let closing: ReadonlyMap<string, Promise<void>> = new Map()
const clipKey = (runId: string, rank: number): string => `${runId}/${rank}`

/** Resolves once the editor's last save of this clip, if any, has settled. */
export function lastSaveOf(runId: string, rank: number): Promise<void> {
  return closing.get(clipKey(runId, rank)) ?? Promise.resolve()
}

export interface ProjectHistory {
  readonly project: ClipProject
  readonly status: SaveStatus
  readonly canUndo: boolean
  readonly canRedo: boolean
  /** One undoable step. */
  readonly apply: (update: (project: ClipProject) => ClipProject) => void
  /** A drag in progress: shown live, recorded only by `commit` (pointer up). */
  readonly preview: (update: (project: ClipProject) => ClipProject) => void
  readonly commit: () => void
  readonly cancel: () => void
  readonly undo: () => void
  readonly redo: () => void
}

/**
 * Undo history and autosave of one clip's project. `opened` is the project as loaded: a new one (another clip,
 * or a reload after a conflict) starts a fresh history and a saver with its revision. The pending change of the
 * previous clip is flushed, not lost.
 */
export function useProjectHistory(runId: string, rank: number, opened: ClipProject): ProjectHistory {
  const [history, dispatch] = useReducer(historyReducer<ClipProject>, opened, initialHistory)
  const [status, setStatus] = useState<SaveStatus>('saved')
  const saver = useRef<Autosaver<ClipProject> | null>(null)
  const sent = useRef(opened)

  useEffect(() => {
    dispatch({ type: 'reset', present: opened })
    sent.current = opened
    setStatus('saved')
    const current = createAutosaver<ClipProject>({
      save: (project, revision) => api.saveProject(runId, rank, { ...project, revision }),
      revision: opened.revision,
      delayMs: AUTOSAVE_DELAY_MS,
      retryMs: AUTOSAVE_RETRY_MS,
      isConflict,
      onStatus: setStatus,
    })
    saver.current = current
    return () => {
      saver.current = null
      const key = clipKey(runId, rank)
      const done: Promise<void> = current.close().finally(() => {
        if (closing.get(key) !== done) return
        closing = new Map([...closing].filter(([other]) => other !== key))
      })
      closing = new Map([...closing, [key, done]])
    }
  }, [runId, rank, opened])

  const { present, gestureStart, past, future } = history
  useEffect(() => {
    if (gestureStart !== null || present === sent.current) return
    sent.current = present
    saver.current?.change(present)
  }, [present, gestureStart])

  const unsaved = status === 'pending' || status === 'saving' || status === 'error'
  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  const apply = useCallback((update: (project: ClipProject) => ClipProject) => dispatch({ type: 'apply', update }), [])
  const preview = useCallback((update: (project: ClipProject) => ClipProject) => dispatch({ type: 'preview', update }), [])
  const commit = useCallback(() => dispatch({ type: 'commit' }), [])
  const cancel = useCallback(() => dispatch({ type: 'cancel' }), [])
  const undo = useCallback(() => dispatch({ type: 'undo' }), [])
  const redo = useCallback(() => dispatch({ type: 'redo' }), [])

  return { project: present, status, canUndo: past.length > 0, canRedo: future.length > 0, apply, preview, commit, cancel, undo, redo }
}
