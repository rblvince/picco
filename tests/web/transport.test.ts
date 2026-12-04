import { describe, expect, it, vi } from 'vitest'
import { createTransport, type FrameClock, type MediaLike } from '../../web/src/lib/editor/transport.ts'
import { cutsOf, makeProject } from '../edl/fixtures.ts'

/** Range 110–140 with 115–120 cut; the source starts at 100, so media time = VOD − 100. */
const project = makeProject(undefined, cutsOf([{ start: 115, end: 120 }]))

function fakeMedia(currentTime = 12): MediaLike & { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> } {
  const media = {
    currentTime,
    paused: true,
    playbackRate: 1,
    play: vi.fn(async () => {
      media.paused = false
    }),
    pause: vi.fn(() => {
      media.paused = true
    }),
  }
  return media
}

function fakeClock(): FrameClock & { step: (now: number) => void } {
  let pending: ((now: number) => void) | null = null
  return {
    request: (callback) => {
      pending = callback
      return 1
    },
    cancel: () => {
      pending = null
    },
    step: (now) => {
      const callback = pending
      pending = null
      callback?.(now)
    },
  }
}

const setup = (media = fakeMedia()) => {
  const clock = fakeClock()
  const onError = vi.fn()
  const transport = createTransport(() => project, { clock, onError })
  transport.attach(media)
  return { transport, media, clock, onError }
}

describe('transport', () => {
  it('seeks in VOD time through the source start and tells the listeners on publish', () => {
    const { transport, media } = setup()
    const listener = vi.fn()
    const stop = transport.subscribe(listener)
    transport.seek(125)
    expect(media.currentTime).toBe(25)
    transport.publish(125)
    expect(transport.vod()).toBe(125)
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    transport.publish(126)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('moves the playhead on seek before the frame is painted, so quick key steps add up', () => {
    const { transport } = setup()
    transport.seek(121)
    transport.seek(transport.vod() + 0.5)
    expect(transport.vod()).toBe(121.5)
  })

  it('toggles play and pause, restarting from the in point at the end', async () => {
    const media = fakeMedia(45)
    const { transport } = setup(media)
    transport.toggle()
    expect(media.currentTime).toBe(10)
    expect(media.play).toHaveBeenCalled()
    expect(transport.rate()).toBe(1)
    await Promise.resolve()
    transport.toggle()
    expect(media.pause).toHaveBeenCalled()
    expect(transport.rate()).toBe(0)
  })

  it('shuttles forward at 1× then 2×, and K stops', () => {
    const { transport, media } = setup()
    transport.shuttle('l')
    expect(media.playbackRate).toBe(1)
    transport.shuttle('l')
    expect(media.playbackRate).toBe(2)
    expect(transport.rate()).toBe(2)
    transport.shuttle('k')
    expect(media.pause).toHaveBeenCalled()
    expect(transport.rate()).toBe(0)
  })

  it('plays backwards by seeking each frame, jumping over cuts and stopping at the in point', () => {
    const media = fakeMedia(21) // VOD 121
    const { transport, clock } = setup(media)
    transport.shuttle('j')
    expect(transport.rate()).toBe(-1)
    clock.step(1000)
    clock.step(1500) // half a second back: 120.5
    expect(media.currentTime).toBeCloseTo(20.5)
    clock.step(2500) // one more second: 119.5 is cut, land on 115
    expect(media.currentTime).toBeCloseTo(15)
    transport.shuttle('j') // 2×
    clock.step(2600)
    clock.step(6000) // far before 110: stop on the in point
    expect(media.currentTime).toBe(10)
    expect(transport.rate()).toBe(0)
  })

  it('reports a refused play and goes back to stopped', async () => {
    const media = fakeMedia()
    media.play.mockRejectedValueOnce(new Error('NotAllowedError'))
    const { transport, onError } = setup(media)
    transport.toggle()
    await vi.waitFor(() => expect(onError).toHaveBeenCalled())
    expect(transport.rate()).toBe(0)
  })

  it('only moves the playhead without a media element', () => {
    const transport = createTransport(() => project, { clock: fakeClock(), onError: vi.fn() })
    expect(() => {
      transport.toggle()
      transport.shuttle('l')
      transport.seek(120)
    }).not.toThrow()
    expect(transport.rate()).toBe(0)
    expect(transport.vod()).toBe(120)
  })

  it('remembers which showing of a moment it plays, and forgets it on a bare seek', () => {
    const opened = makeProject(undefined, {
      segments: [
        { id: 's3', source: { start: 132, end: 134 } },
        { id: 's1', source: { start: 110, end: 120 } },
        { id: 's2', source: { start: 125, end: 134 } },
      ],
    })
    const media = fakeMedia(45)
    const transport = createTransport(() => opened, { clock: fakeClock(), onError: vi.fn() })
    transport.attach(media)
    expect(transport.segment()).toBe(0)
    transport.seek(133, 2)
    expect(transport.segment()).toBe(2)
    transport.publish(133.5, 2)
    expect(transport.segment()).toBe(2)
    transport.seek(130) // a frame step inside the same showing keeps it
    expect(transport.segment()).toBe(2)
    transport.seek(112)
    expect(transport.segment()).toBeNull()
    transport.toggle() // 112 is not the end: playing on from there
    expect(media.currentTime).toBe(12)
  })
})
