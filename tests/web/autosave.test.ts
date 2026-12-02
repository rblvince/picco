import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAutosaver, type SaveStatus } from '../../web/src/lib/editor/autosave.ts'

const DELAY = 1000
const RETRY = 5000

class Conflict extends Error {}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(save: (value: string, revision: number) => Promise<{ revision: number }>) {
  const statuses: SaveStatus[] = []
  const saver = createAutosaver({
    save,
    revision: 3,
    delayMs: DELAY,
    retryMs: RETRY,
    isConflict: (error) => error instanceof Conflict,
    onStatus: (status) => statuses.push(status),
  })
  return { saver, statuses, last: () => statuses.at(-1) }
}

describe('createAutosaver', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('saves the latest value once, a second after the last change, with the known revision', async () => {
    const save = vi.fn(async (_value: string, revision: number) => ({ revision: revision + 1 }))
    const { saver, last } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY - 100)
    saver.change('b')
    expect(last()).toBe('pending')
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('b', 3)
    expect(last()).toBe('saved')
  })

  it('sends the revision the server returned with the next save', async () => {
    const save = vi.fn(async (_value: string, revision: number) => ({ revision: revision + 1 }))
    const { saver } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY)
    saver.change('b')
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(save).toHaveBeenLastCalledWith('b', 4)
  })

  it('never has two saves in flight: a change made meanwhile is saved after the answer', async () => {
    const first = deferred<{ revision: number }>()
    const save = vi.fn((_value: string, revision: number) => (revision === 3 ? first.promise : Promise.resolve({ revision: revision + 1 })))
    const { saver, last } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(last()).toBe('saving')
    saver.change('b')
    await vi.advanceTimersByTimeAsync(DELAY * 3)
    expect(save).toHaveBeenCalledTimes(1)

    first.resolve({ revision: 4 })
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('b', 4)
    expect(last()).toBe('saved')
  })

  it('stops saving on a conflict, so the other tab is never overwritten', async () => {
    const save = vi.fn(async () => {
      throw new Conflict('changed elsewhere')
    })
    const { saver, last } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(last()).toBe('conflict')

    saver.change('b')
    await vi.advanceTimersByTimeAsync(RETRY * 2)
    expect(save).toHaveBeenCalledTimes(1)
    expect(last()).toBe('conflict')
  })

  it('retries a failed save on its own, keeping the unsaved value', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ revision: 4 })
    const { saver, last } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(last()).toBe('error')

    await vi.advanceTimersByTimeAsync(RETRY)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('a', 3)
    expect(last()).toBe('saved')
  })

  it('flush saves the pending value at once, for a clip switch or a page close', async () => {
    const save = vi.fn(async () => ({ revision: 4 }))
    const { saver } = setup(save)

    saver.change('a')
    await saver.flush()

    expect(save).toHaveBeenCalledWith('a', 3)
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('flush with nothing pending does not call the server', async () => {
    const save = vi.fn(async () => ({ revision: 4 }))
    await setup(save).saver.flush()
    expect(save).not.toHaveBeenCalled()
  })

  it('does nothing after stop, even when an answer arrives late', async () => {
    const pending = deferred<{ revision: number }>()
    const save = vi.fn(() => pending.promise)
    const { saver, statuses } = setup(save)

    saver.change('a')
    await vi.advanceTimersByTimeAsync(DELAY)
    saver.stop()
    const seen = statuses.length
    pending.resolve({ revision: 4 })
    saver.change('b')
    await vi.advanceTimersByTimeAsync(RETRY)

    expect(save).toHaveBeenCalledTimes(1)
    expect(statuses).toHaveLength(seen)
  })

  it('close saves the pending value without reporting to the next clip, and keeps retrying a failed save', async () => {
    let failures = 2
    const save = vi.fn(async (_value: string, revision: number) => {
      if (failures-- > 0) throw new Error('offline')
      return { revision: revision + 1 }
    })
    const { saver, statuses } = setup(save)
    saver.change('a')
    const before = statuses.length

    const closed = saver.close()
    await vi.advanceTimersByTimeAsync(RETRY * 3)
    await closed

    expect(save).toHaveBeenCalledTimes(3)
    expect(save).toHaveBeenLastCalledWith('a', 3)
    expect(statuses.slice(before)).toEqual([])
  })

  it('close gives up after a few failed retries instead of retrying forever', async () => {
    const save = vi.fn(async () => {
      throw new Error('offline')
    })
    const { saver } = setup(save)
    saver.change('a')

    const closed = saver.close()
    await vi.advanceTimersByTimeAsync(RETRY * 20)
    await closed

    expect(save.mock.calls.length).toBeLessThanOrEqual(4)
  })
})
