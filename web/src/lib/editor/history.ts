/**
 * Undo history of the editor (spec §7.2): a reducer over { past, present, future }. A drag streams `preview`
 * actions that show the value live without recording it; `commit` on pointer up turns the whole gesture into
 * one step, `cancel` puts the value back.
 */

export const HISTORY_LIMIT = 100

export interface History<T> {
  readonly past: readonly T[]
  readonly present: T
  readonly future: readonly T[]
  /** The value before the drag in progress; null when no drag is open. */
  readonly gestureStart: T | null
}

/** The new value, or how to derive it from the current one (two events before a render both count). */
type Change<T> = { readonly next: T } | { readonly update: (present: T) => T }

export type HistoryAction<T> =
  | ({ readonly type: 'apply' } & Change<T>)
  | ({ readonly type: 'preview' } & Change<T>)
  | { readonly type: 'commit' }
  | { readonly type: 'cancel' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'reset'; readonly present: T }

export const initialHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], gestureStart: null })

/** `present` becomes `next`, with `from` as the new undo step; a no-op step is not recorded. */
function record<T>(state: History<T>, from: T, next: T): History<T> {
  if (from === next) return { ...state, present: next, gestureStart: null }
  return { past: [...state.past, from].slice(-HISTORY_LIMIT), present: next, future: [], gestureStart: null }
}

const resolve = <T>(change: Change<T>, present: T): T => ('update' in change ? change.update(present) : change.next)

export function historyReducer<T>(state: History<T>, action: HistoryAction<T>): History<T> {
  const { past, present, future, gestureStart } = state
  switch (action.type) {
    case 'apply': {
      const next = resolve(action, present)
      if (gestureStart === null && next === present) return state
      return record(state, gestureStart ?? present, next)
    }
    case 'preview':
      return { ...state, present: resolve(action, present), gestureStart: gestureStart ?? present }
    case 'commit':
      return gestureStart === null ? state : record(state, gestureStart, present)
    case 'cancel':
      return gestureStart === null ? state : { ...state, present: gestureStart, gestureStart: null }
    case 'undo': {
      const previous = past.at(-1)
      if (gestureStart !== null || previous === undefined) return state
      return { past: past.slice(0, -1), present: previous, future: [present, ...future], gestureStart: null }
    }
    case 'redo': {
      const [next, ...rest] = future
      if (gestureStart !== null || next === undefined) return state
      return { past: [...past, present].slice(-HISTORY_LIMIT), present: next, future: rest, gestureStart: null }
    }
    case 'reset':
      return initialHistory(action.present)
  }
}
