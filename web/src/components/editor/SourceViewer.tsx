import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { ClipProject, Region } from '../../../../src/core/edl/types.ts'
import { croppable, dragCrop, lockRatio, setCrop, type CropLayer, type CropMode } from '../../lib/editor/crop.ts'
import { mediaOf } from '../../lib/editor/playback.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'

type Props = {
  readonly project: ClipProject
  readonly src: string
  readonly transport: Transport
  readonly history: Pick<ProjectHistory, 'apply' | 'preview' | 'commit' | 'cancel'>
  readonly selected: string | null
  readonly onSelect: (id: string | null) => void
  readonly disabled: boolean
}

type Drag = { readonly id: string; readonly mode: CropMode; readonly x: number; readonly y: number; readonly start: Region }

/** Arrows move a crop by 1% of the frame; ⇧ resizes it. */
const KEY_STEP = 0.01
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
}
/** The source frame follows a stopped playhead once it drifts this far (seconds). */
const SYNC_DRIFT = 0.02

const pct = (value: number): string => `${value * 100}%`
const whole = (value: number): number => Math.round(value * 100)

/**
 * The horizontal source at the playhead with one rectangle per video or backdrop layer (spec §7.3).
 * Drag to move, drag the corner to resize; the aspect stays that of the layer's box unless ⌥ is held.
 */
export function SourceViewer({ project, src, transport, history, selected, onSelect, disabled }: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const drag = useRef<Drag | null>(null)
  const latest = useRef(project)
  useEffect(() => {
    latest.current = project
  })

  // A still of the source under the playhead; the program viewer plays the sound.
  useEffect(() => {
    const follow = (): void => {
      const element = video.current
      if (!element || element.readyState === 0) return
      const target = mediaOf(latest.current, transport.vod())
      if (Math.abs(element.currentTime - target) > SYNC_DRIFT) element.currentTime = target
    }
    follow()
    const element = video.current
    element?.addEventListener('loadedmetadata', follow)
    const stop = transport.subscribe(follow)
    return () => {
      stop()
      element?.removeEventListener('loadedmetadata', follow)
    }
  }, [transport])

  const layers = croppable(project)
  const ratioOf = (layer: CropLayer): number => lockRatio(layer, project.source)

  const begin = (layer: CropLayer, mode: CropMode) => (event: PointerEvent<HTMLElement>): void => {
    if (disabled || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    onSelect(layer.id)
    drag.current = { id: layer.id, mode, x: event.clientX, y: event.clientY, start: layer.crop }
  }

  const move = (layer: CropLayer) => (event: PointerEvent<HTMLElement>): void => {
    const current = drag.current
    const box = frame.current?.getBoundingClientRect()
    if (!current || !box || current.id !== layer.id) return
    const dx = (event.clientX - current.x) / box.width
    const dy = (event.clientY - current.y) / box.height
    const crop = dragCrop(current.start, current.mode, dx, dy, { ratio: ratioOf(layer), free: event.altKey })
    history.preview((p) => setCrop(p, current.id, crop))
  }

  const end = (keep: boolean) => (): void => {
    if (!drag.current) return
    drag.current = null
    if (keep) history.commit()
    else history.cancel()
  }

  const nudge = (layer: CropLayer) => (event: KeyboardEvent<HTMLElement>): void => {
    const delta = ARROWS[event.key]
    if (disabled || !delta) return
    event.preventDefault()
    const mode: CropMode = event.shiftKey ? 'resize' : 'move'
    const crop = dragCrop(layer.crop, mode, delta[0], delta[1], { ratio: ratioOf(layer), free: event.altKey })
    history.apply((p) => setCrop(p, layer.id, crop))
  }

  return (
    <div
      ref={frame}
      onPointerDown={() => onSelect(null)}
      className="relative aspect-video overflow-hidden rounded-[6px] bg-black select-none"
    >
      <video ref={video} src={src} muted playsInline preload="auto" className="pointer-events-none size-full object-contain" aria-hidden="true" />
      {layers.map((layer) => {
        const active = layer.id === selected
        const { crop } = layer
        return (
          <div
            key={layer.id}
            role="group"
            tabIndex={disabled ? -1 : 0}
            data-arrows
            aria-label={`Ritaglio di ${layer.name}: x ${whole(crop.x)}%, y ${whole(crop.y)}%, ${whole(crop.width)}% × ${whole(crop.height)}%. Frecce per spostare, Maiusc+frecce per ridimensionare, Alt per l’aspetto libero.`}
            onFocus={() => onSelect(layer.id)}
            onKeyDown={nudge(layer)}
            onPointerDown={begin(layer, 'move')}
            onPointerMove={move(layer)}
            onPointerUp={end(true)}
            onPointerCancel={end(false)}
            style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.width), height: pct(crop.height) }}
            className={`absolute touch-none outline-none focus-visible:ring-2 focus-visible:ring-white ${
              disabled ? 'cursor-not-allowed' : 'cursor-move'
            } ${active ? 'z-10 border-2 border-sign bg-sign/10' : 'border border-dashed border-ink-2/70'}`}
          >
            <span className={`absolute top-0 left-0 px-1.5 text-[11px] font-semibold ${active ? 'bg-sign text-sign-ink' : 'bg-black/60 text-ink-2'}`}>
              {layer.name}
            </span>
            {active && (
              <span
                aria-hidden="true"
                onPointerDown={begin(layer, 'resize')}
                className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize touch-none rounded-[2px] bg-sign"
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
