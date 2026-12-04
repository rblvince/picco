import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ClipProject } from '../../lib/api.ts'
import { CANVAS, drawPlan } from '../../lib/editor/draw.ts'
import { paint, type Scratch } from '../../lib/editor/paint.ts'
import { clockAt, formatClock, playbackStep, playheadAtOutput, vodOf, volumeOf } from '../../lib/editor/playback.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import { outputDuration } from '../../../../src/core/edl/evaluate.ts'
import { Icon } from '../icons.tsx'
import { SafeZoneOverlay } from './SafeZoneOverlay.tsx'
import { Button, ErrorNote } from '../ui.tsx'

type Props = {
  readonly project: ClipProject
  /** The playback proxy of the clip's horizontal source. */
  readonly src: string
  /** The shared playhead: this viewer drives the media, the timeline and the keys move it. */
  readonly transport: Transport
}

/** The browser has a decoded frame to draw (HTMLMediaElement.HAVE_CURRENT_DATA). */
const HAVE_CURRENT_DATA = 2
const SCRUB_STEP = 0.01

const supportsFrameCallback = (): boolean => 'requestVideoFrameCallback' in HTMLVideoElement.prototype

/**
 * The 9:16 program (spec §6.2): a hidden proxy video painted layer by layer on a 540×960 canvas, cuts
 * skipped while playing, the clock in output time. Every frame reads the latest project from a ref, so
 * an edit shows on the next frame without restarting playback.
 */
export function ProgramViewer({ project, src, transport }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const scrub = useRef<HTMLInputElement>(null)
  const scratch = useRef<Scratch | null>(null)
  const latest = useRef(project)
  const playing = useSyncExternalStore(transport.subscribe, () => transport.rate() !== 0)
  const [error, setError] = useState<string | null>(null)
  const [zones, setZones] = useState(true)
  const duration = outputDuration(project)

  /** Paints the frame under the playhead; while playing, jumps over cuts and stops at the end. */
  const frame = useCallback(() => {
    const element = video.current
    const ctx = canvas.current?.getContext('2d')
    if (!element || !ctx) return
    const current = latest.current
    const vod = vodOf(current, element.currentTime)
    let segment = transport.segment()
    if (!element.paused) {
      const step = playbackStep(current, vod, segment)
      if (step.kind === 'seek') {
        transport.seek(step.vod, step.segment)
        return
      }
      if (step.kind === 'end') element.pause()
      else segment = step.segment
    }
    scratch.current ??= createScratch()
    if (!scratch.current) return
    const ready = element.readyState >= HAVE_CURRENT_DATA
    const size = ready ? { width: element.videoWidth, height: element.videoHeight } : { width: 0, height: 0 }
    paint(ctx, scratch.current, element, drawPlan(current, vod, size))
    const shown = clockAt(current, vod, segment)
    if (clock.current) clock.current.textContent = formatClock(shown)
    if (scrub.current) scrub.current.value = String(shown)
    transport.publish(vod, segment)
  }, [transport])

  // An edit repaints at once, even while paused; the audio follows the project's gain.
  useEffect(() => {
    latest.current = project
    const element = video.current
    if (element) element.volume = volumeOf(project.audio)
    frame()
  }, [project, frame])

  // The paint loop: one paint per decoded frame where supported, per animation frame otherwise.
  useEffect(() => {
    const element = video.current
    if (!element) return
    let stopped = false
    let handle = 0
    const useFrames = supportsFrameCallback()
    const schedule = (): void => {
      handle = useFrames ? element.requestVideoFrameCallback(tick) : requestAnimationFrame(tick)
    }
    const tick = (): void => {
      if (stopped) return
      frame()
      schedule()
    }
    const toStart = (): void => {
      const start = playheadAtOutput(latest.current, 0)
      transport.seek(start.vod, start.segment)
    }
    // The clip's end pauses the media itself: forward playback is over. Backwards play keeps it paused on purpose.
    const onPause = (): void => {
      if (transport.rate() > 0) transport.stop()
    }
    const onError = (): void => setError('Il proxy non si riesce a riprodurre.')
    element.addEventListener('loadedmetadata', toStart)
    element.addEventListener('seeked', frame)
    element.addEventListener('loadeddata', frame)
    transport.attach(element)
    element.addEventListener('pause', onPause)
    element.addEventListener('error', onError)
    schedule()
    return () => {
      stopped = true
      if (useFrames) element.cancelVideoFrameCallback(handle)
      else cancelAnimationFrame(handle)
      element.removeEventListener('loadedmetadata', toStart)
      element.removeEventListener('seeked', frame)
      element.removeEventListener('loadeddata', frame)
      transport.attach(null)
      element.removeEventListener('pause', onPause)
      element.removeEventListener('error', onError)
    }
  }, [src, frame, transport])

  const seekOutput = (seconds: number): void => {
    transport.stop()
    const head = playheadAtOutput(latest.current, seconds)
    transport.seek(head.vod, head.segment)
  }

  return (
    <figure className="space-y-3">
      <div className="grid place-items-center rounded-[6px] bg-black">
        <div className="relative">
          <canvas
            ref={canvas}
            width={CANVAS.width}
            height={CANVAS.height}
            aria-label="Anteprima del montaggio"
            className="block aspect-[9/16] h-[min(52vh,640px)] w-auto"
          />
          {zones && <SafeZoneOverlay />}
        </div>
        <video ref={video} src={src} preload="auto" playsInline className="pointer-events-none fixed size-px opacity-0" aria-hidden="true" />
      </div>
      <figcaption className="flex items-center gap-3">
        <Button tone="quiet" size="sm" onClick={transport.toggle} aria-label={playing ? 'Pausa' : 'Riproduci'}>
          <Icon name={playing ? 'pause' : 'play'} />
        </Button>
        <input
          ref={scrub}
          type="range"
          min={0}
          max={duration}
          step={SCRUB_STEP}
          defaultValue={0}
          onChange={(event) => seekOutput(Number(event.currentTarget.value))}
          aria-label="Posizione nella clip"
          className="min-w-0 flex-1 accent-sign"
        />
        <Button tone="quiet" size="sm" aria-pressed={zones} onClick={() => setZones((on) => !on)} title="Mostra dove TikTok copre il video">
          <Icon name="eye" />
          Zone
        </Button>
        <p className="font-mono text-sm text-ink-2 tabular-nums">
          <span ref={clock}>0:00.0</span>
          <span className="text-ink-3"> / {formatClock(duration)}</span>
        </p>
      </figcaption>
      {error && <ErrorNote>{error}</ErrorNote>}
    </figure>
  )
}

function createScratch(): Scratch | null {
  const buffer = document.createElement('canvas')
  const ctx = buffer.getContext('2d')
  return ctx ? { canvas: buffer, ctx } : null
}
