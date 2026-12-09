import { describe, expect, it, vi } from 'vitest'
import type { ClipProject } from '../../src/core/edl/types.ts'
import { speechMap } from '../../src/core/speech.ts'
import { HttpError } from '../../src/server/errors.ts'
import { createHouseEditor, isHandEdited, type HouseEditDeps } from '../../src/server/house-edit.ts'
import { makeProject } from '../edl/fixtures.ts'

const PRESET = { cam: null, peakAt: 120, heat: [], chatRatio: null }

/** Fakes for every step, recording what was saved, rendered and announced. */
function fakes(overrides: Partial<HouseEditDeps> = {}) {
  const saved: ClipProject[] = []
  const rendered: string[] = []
  const done: string[] = []
  const locked = new Set<string>()
  const deps: HouseEditDeps = {
    open: async () => makeProject(),
    handEdited: async (_id, _rank, project) => project.revision > 0,
    save: async (_id, _rank, project) => {
      saved.push(project)
      return { revision: project.revision + 1 }
    },
    render: async (id, rank) => {
      rendered.push(`${id}#${rank}`)
    },
    speech: async () => {
      throw new HttpError(503, 'no whisper')
    },
    context: async () => PRESET,
    tuning: async () => undefined,
    lock: (key) => {
      if (locked.has(key)) return false
      locked.add(key)
      return true
    },
    unlock: (key) => {
      locked.delete(key)
    },
    done: async (id, rank) => {
      done.push(`${id}#${rank}`)
    },
    logError: () => {},
    ...overrides,
  }
  return { deps, saved, rendered, done, locked }
}

/** A promise held open until released, to look at the queue mid-edit. */
function gate() {
  let release = (): void => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  return { opened, release }
}

describe('house editor', () => {
  it('edits an approved clip with the house recipe, renders it, then saves it', async () => {
    const { deps, saved, rendered, done } = fakes()
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(rendered).toEqual(['run#1'])
    expect(saved).toHaveLength(1)
    expect(saved[0]!.finish).toMatchObject({ subtitles: true, signature: true, zoomCuts: true, loop: true })
    expect(done).toEqual(['run#1'])
    expect(editor.state('run', 1)).toBeNull()
  })

  it('never overwrites a project the user already edited by hand', async () => {
    const { deps, saved, rendered } = fakes({ open: async () => ({ ...makeProject(), revision: 3 }) })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(saved).toEqual([])
    expect(rendered).toEqual([])
  })

  it('edits one clip at a time, in the order they were approved', async () => {
    const hold = gate()
    const order: string[] = []
    const { deps } = fakes({
      render: async (_id, rank) => {
        order.push(`start ${rank}`)
        if (rank === 1) await hold.opened
        order.push(`end ${rank}`)
      },
    })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    editor.enqueue('run', 2)
    await vi.waitFor(() => expect(order).toEqual(['start 1']))
    expect(editor.state('run', 1)).toBe('editing')
    expect(editor.state('run', 2)).toBe('queued')
    hold.release()
    await editor.idle()
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2'])
  })

  it('approving twice queues the clip once', async () => {
    const { deps, rendered } = fakes()
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(rendered).toEqual(['run#1'])
  })

  it('a rejection drops a clip still waiting in the queue', async () => {
    const hold = gate()
    const rendered: string[] = []
    const { deps } = fakes({
      render: async (id, rank) => {
        if (rank === 1) await hold.opened
        rendered.push(`${id}#${rank}`)
      },
    })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    editor.enqueue('run', 2)
    editor.cancel('run', 2)
    expect(editor.state('run', 2)).toBeNull()
    hold.release()
    await editor.idle()
    expect(rendered).toEqual(['run#1'])
  })

  it('a rejection during the render keeps the edit unsaved', async () => {
    const hold = gate()
    const { deps, saved, done } = fakes({ render: () => hold.opened })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await vi.waitFor(() => expect(editor.state('run', 1)).toBe('editing'))
    editor.cancel('run', 1)
    hold.release()
    await editor.idle()
    expect(saved).toEqual([])
    expect(done).toEqual([])
  })

  it('approving again during the render withdraws the rejection', async () => {
    const hold = gate()
    const { deps, saved } = fakes({ render: () => hold.opened })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await vi.waitFor(() => expect(editor.state('run', 1)).toBe('editing'))
    editor.cancel('run', 1)
    editor.enqueue('run', 1)
    hold.release()
    await editor.idle()
    expect(saved).toHaveLength(1)
  })

  it('leaves the clip alone while the user renders it by hand', async () => {
    const { deps, rendered, locked } = fakes()
    locked.add('run#1')
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(rendered).toEqual([])
    expect(locked.has('run#1')).toBe(true)
  })

  it('holds the render lock while editing and gives it back after a failure', async () => {
    const logError = vi.fn()
    let lockedDuringRender = false
    const { deps, locked } = fakes({
      render: async () => {
        lockedDuringRender = locked.has('run#1')
        throw new Error('ffmpeg exploded')
      },
      logError,
    })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(lockedDuringRender).toBe(true)
    expect(locked.has('run#1')).toBe(false)
    expect(editor.state('run', 1)).toBe('failed')
    expect(logError).toHaveBeenCalledOnce()
  })

  it('a failed clip can be approved again and retried', async () => {
    let attempts = 0
    const { deps, done } = fakes({
      render: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('first try fails')
      },
    })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    editor.enqueue('run', 1)
    await editor.idle()
    expect(done).toEqual(['run#1'])
    expect(editor.state('run', 1)).toBeNull()
  })

  it('reports a speech failure that is not a missing whisper, and edits without speech', async () => {
    const logError = vi.fn()
    const { deps, rendered } = fakes({
      speech: async () => {
        throw new Error('disk full')
      },
      logError,
    })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(rendered).toEqual(['run#1'])
    expect(logError).toHaveBeenCalledOnce()
  })

  it('uses the speech when there is one: the dead air is cut', async () => {
    const words = [
      { text: 'uno', start: 111, end: 111.3 },
      { text: 'due.', start: 111.4, end: 111.7 },
      { text: 'tre', start: 125, end: 125.3 },
      { text: 'quattro.', start: 125.4, end: 125.7 },
    ]
    const map = speechMap(words, [])
    const { deps, saved } = fakes({ speech: async () => ({ map, reactionAt: null, peakAt: 120 }) })
    const editor = createHouseEditor(deps)
    editor.enqueue('run', 1)
    await editor.idle()
    expect(saved[0]!.segments.length).toBeGreaterThan(1)
  })
})

describe('isHandEdited', () => {
  const clip = { subtitles: false } as Parameters<typeof isHandEdited>[0]

  it('treats a saved project or an already subtitled render as the user\'s own work', () => {
    expect(isHandEdited(clip, makeProject())).toBe(false)
    expect(isHandEdited(clip, { ...makeProject(), revision: 1 })).toBe(true)
    expect(isHandEdited({ ...clip, subtitles: true }, makeProject())).toBe(true)
  })
})
