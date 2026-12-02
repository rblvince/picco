import { describe, expect, it } from 'vitest'
import { HISTORY_LIMIT, historyReducer, initialHistory, type History, type HistoryAction } from '../../web/src/lib/editor/history.ts'

const run = (actions: readonly HistoryAction<number>[], start: History<number> = initialHistory(0)): History<number> =>
  actions.reduce(historyReducer<number>, start)

describe('historyReducer', () => {
  it('records each applied change as one undoable step and redoes it', () => {
    const state = run([{ type: 'apply', next: 1 }, { type: 'apply', next: 2 }, { type: 'undo' }])

    expect(state.present).toBe(1)
    expect(run([{ type: 'redo' }], state).present).toBe(2)
    expect(run([{ type: 'undo' }, { type: 'undo' }, { type: 'undo' }], state).present).toBe(0)
  })

  it('drops the redo branch when a new change is applied after an undo', () => {
    const state = run([{ type: 'apply', next: 1 }, { type: 'undo' }, { type: 'apply', next: 5 }])

    expect(state.future).toEqual([])
    expect(run([{ type: 'redo' }], state).present).toBe(5)
  })

  it('derives the next value from the current one, so two quick events both count', () => {
    const add = (n: number) => n + 1
    const state = run([{ type: 'apply', update: add }, { type: 'apply', update: add }, { type: 'preview', update: add }, { type: 'preview', update: add }, { type: 'commit' }])

    expect(state.present).toBe(4)
    expect(state.past).toEqual([0, 1, 2])
  })

  it('ignores a change that leaves the value as it is', () => {
    const start = run([{ type: 'apply', next: 1 }])
    expect(run([{ type: 'apply', next: 1 }], start)).toBe(start)
  })

  it(`keeps at most ${HISTORY_LIMIT} steps, forgetting the oldest`, () => {
    const many = Array.from({ length: HISTORY_LIMIT + 20 }, (_, i): HistoryAction<number> => ({ type: 'apply', next: i + 1 }))
    const state = run(many)

    expect(state.past).toHaveLength(HISTORY_LIMIT)
    expect(state.past[0]).toBe(20)
  })

  it('turns a whole drag into a single step, committed on pointer up', () => {
    const state = run([{ type: 'preview', next: 1 }, { type: 'preview', next: 2 }, { type: 'preview', next: 3 }, { type: 'commit' }])

    expect(state.present).toBe(3)
    expect(state.past).toEqual([0])
    expect(run([{ type: 'undo' }], state).present).toBe(0)
  })

  it('shows the drag live without recording it, and cancel puts the value back', () => {
    const dragging = run([{ type: 'preview', next: 4 }])
    expect(dragging.present).toBe(4)
    expect(dragging.past).toEqual([])

    const cancelled = run([{ type: 'cancel' }], dragging)
    expect(cancelled.present).toBe(0)
    expect(cancelled.gestureStart).toBeNull()
  })

  it('records nothing for a drag that ends where it started', () => {
    const state = run([{ type: 'preview', next: 3 }, { type: 'preview', next: 0 }, { type: 'commit' }])
    expect(state.past).toEqual([])
  })

  it('does not undo or redo while a drag is in progress', () => {
    const dragging = run([{ type: 'apply', next: 1 }, { type: 'preview', next: 2 }])
    expect(run([{ type: 'undo' }], dragging)).toBe(dragging)
  })

  it('closes an open drag when a regular change arrives', () => {
    const state = run([{ type: 'preview', next: 2 }, { type: 'apply', next: 3 }])

    expect(state.past).toEqual([0])
    expect(state.gestureStart).toBeNull()
  })

  it('starts over from a reloaded value', () => {
    const state = run([{ type: 'apply', next: 1 }, { type: 'reset', present: 9 }])
    expect(state).toEqual(initialHistory(9))
  })
})
