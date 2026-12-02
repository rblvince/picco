import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startPoll } from '../../web/src/lib/poll.ts'

const INTERVAL = 3000

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('startPoll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('never has two requests in flight, waiting for each answer before scheduling the next', async () => {
    const pending = deferred<string>()
    const fetch = vi.fn(() => pending.promise)
    const stop = startPoll({ fetch, onData: () => {}, onFailures: () => {}, generation: () => 0, intervalMs: INTERVAL })

    await vi.advanceTimersByTimeAsync(INTERVAL * 5)
    expect(fetch).toHaveBeenCalledTimes(1)

    pending.resolve('done')
    await vi.advanceTimersByTimeAsync(INTERVAL)
    expect(fetch).toHaveBeenCalledTimes(2)
    stop()
  })

  it('drops an answer requested before a local change, so a stale snapshot never overwrites it', async () => {
    const pending = deferred<string>()
    let generation = 0
    const onData = vi.fn()
    const stop = startPoll({ fetch: () => pending.promise, onData, onFailures: () => {}, generation: () => generation, intervalMs: INTERVAL })

    await vi.advanceTimersByTimeAsync(INTERVAL)
    generation = 1
    pending.resolve('stale')
    await vi.advanceTimersByTimeAsync(0)

    expect(onData).not.toHaveBeenCalled()
    stop()
  })

  it('counts consecutive failures and resets the count on the next success', async () => {
    const fetch = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue('back')
    const onFailures = vi.fn()
    const onData = vi.fn()
    const stop = startPoll({ fetch, onData, onFailures, generation: () => 0, intervalMs: INTERVAL })

    await vi.advanceTimersByTimeAsync(INTERVAL * 3)

    expect(onFailures.mock.calls.map(([count]) => count)).toEqual([1, 2, 0])
    expect(onData).toHaveBeenCalledWith('back')
    stop()
  })

  it('ignores answers and schedules nothing once stopped', async () => {
    const pending = deferred<string>()
    const fetch = vi.fn(() => pending.promise)
    const onData = vi.fn()
    const stop = startPoll({ fetch, onData, onFailures: () => {}, generation: () => 0, intervalMs: INTERVAL })

    await vi.advanceTimersByTimeAsync(INTERVAL)
    stop()
    pending.resolve('late')
    await vi.advanceTimersByTimeAsync(INTERVAL * 3)

    expect(onData).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
