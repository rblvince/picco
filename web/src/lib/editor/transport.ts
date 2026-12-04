/**
 * The editor's one playhead (spec §7.3): the program viewer paints it, the timeline draws and drags it,
 * the keys drive it. Forward playback is the media element's own; backwards (J) is a seek per frame,
 * since browsers do not play video in reverse.
 */
import type { ClipProject } from '../../../../src/core/edl/types.ts'
import { mediaOf, playbackStep, reverseLanding, vodAtOutput, vodOf } from './playback.ts'
import { nextShuttle, type ShuttleKey } from './timeline.ts'

/** The part of HTMLVideoElement the transport drives. */
export interface MediaLike {
  currentTime: number
  playbackRate: number
  readonly paused: boolean
  play(): Promise<void>
  pause(): void
}

export interface FrameClock {
  request(callback: (now: number) => void): number
  cancel(handle: number): void
}

export interface Transport {
  attach(media: MediaLike | null): void
  /** The playhead in VOD seconds: the last seek, or the frame painted since. */
  vod(): number
  /** 0 stopped, 1 or 2 forward, −1 or −2 backwards. */
  rate(): number
  /** Called on every painted frame and on every rate change. */
  subscribe(listener: () => void): () => void
  /** The viewer reports the frame it just painted. */
  publish(vod: number): void
  seek(vod: number): void
  toggle(): void
  shuttle(key: ShuttleKey): void
  stop(): void
}

export const browserClock: FrameClock = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
}

export function createTransport(
  getProject: () => ClipProject,
  { clock = browserClock, onError }: { readonly clock?: FrameClock; readonly onError: (message: string) => void },
): Transport {
  let media: MediaLike | null = null
  let rate = 0
  let vod = vodAtOutput(getProject(), 0)
  let reverse: { handle: number; last: number | null } | null = null
  const listeners = new Set<() => void>()
  const notify = (): void => listeners.forEach((listener) => listener())

  const setRate = (next: number): void => {
    if (next === rate) return
    rate = next
    notify()
  }

  const stopReverse = (): void => {
    if (reverse) clock.cancel(reverse.handle)
    reverse = null
  }

  /** The playhead moves at once: the next key reads it before the viewer paints the frame. */
  const seek = (target: number): void => {
    vod = target
    notify()
    if (media) media.currentTime = mediaOf(getProject(), target)
  }

  const stop = (): void => {
    stopReverse()
    media?.pause()
    setRate(0)
  }

  const reverseTick = (now: number): void => {
    if (!reverse || !media) return
    const elapsed = reverse.last === null ? 0 : (now - reverse.last) / 1000
    const project = getProject()
    const landing = reverseLanding(project, vodOf(project, media.currentTime) - elapsed * Math.abs(rate))
    if (landing === null) {
      seek(vodAtOutput(project, 0))
      stop()
      return
    }
    seek(landing)
    reverse = { handle: clock.request(reverseTick), last: now }
  }

  const playForward = (speed: number): void => {
    if (!media) return
    stopReverse()
    const project = getProject()
    if (playbackStep(project, vodOf(project, media.currentTime)).kind === 'end') seek(vodAtOutput(project, 0))
    media.playbackRate = speed
    setRate(speed)
    media.play().catch(() => {
      setRate(0)
      onError('Il browser ha bloccato la riproduzione: riprovi con un clic.')
    })
  }

  const playBackward = (speed: number): void => {
    if (!media) return
    media.pause()
    setRate(speed)
    if (!reverse) reverse = { handle: clock.request(reverseTick), last: null }
  }

  return {
    attach: (next) => {
      stop()
      media = next
    },
    vod: () => vod,
    rate: () => rate,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish: (painted) => {
      vod = painted
      notify()
    },
    seek,
    toggle: () => (rate !== 0 ? stop() : playForward(1)),
    shuttle: (key) => {
      const next = nextShuttle(rate, key)
      if (next === 0) stop()
      else if (next > 0) playForward(next)
      else playBackward(next)
    },
    stop,
  }
}
