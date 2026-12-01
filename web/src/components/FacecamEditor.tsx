import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { moveRegion, resizeRegion, type Region } from '../lib/region.ts'

interface FacecamEditorProps {
  readonly src: string
  readonly region: Region
  readonly onChange: (region: Region) => void
}

type Drag = { readonly mode: 'move' | 'resize'; readonly x: number; readonly y: number; readonly start: Region }

const KEY_STEP = 0.01
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
}

const pct = (value: number): string => `${value * 100}%`
const whole = (value: number): number => Math.round(value * 100)

/**
 * Horizontal source video with a rectangle marking the facecam.
 * Mouse/touch: drag to move, drag the corner to resize. Keyboard: arrows move, Shift+arrows resize.
 */
export function FacecamEditor({ src, region, onChange }: FacecamEditorProps) {
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  const begin = (mode: Drag['mode']) => (event: PointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { mode, x: event.clientX, y: event.clientY, start: region }
  }

  // Move/up events from the captured resize handle bubble here, so one handler serves both modes.
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current
    const box = frame.current?.getBoundingClientRect()
    if (!current || !box) return
    const dx = (event.clientX - current.x) / box.width
    const dy = (event.clientY - current.y) / box.height
    onChange(current.mode === 'move' ? moveRegion(current.start, dx, dy) : resizeRegion(current.start, dx, dy))
  }

  const end = () => {
    drag.current = null
  }

  const nudge = (event: KeyboardEvent<HTMLElement>) => {
    const delta = ARROWS[event.key]
    if (!delta) return
    event.preventDefault()
    onChange(event.shiftKey ? resizeRegion(region, ...delta) : moveRegion(region, ...delta))
  }

  return (
    <div ref={frame} className="relative aspect-video overflow-hidden rounded-[4px] bg-black select-none">
      <video src={src} muted controls preload="metadata" className="size-full object-contain" />
      <div
        role="group"
        aria-label={`Area della facecam: x ${whole(region.x)}%, y ${whole(region.y)}%, ${whole(region.width)}% × ${whole(region.height)}%. Frecce per spostare, Maiusc+frecce per ridimensionare.`}
        tabIndex={0}
        onKeyDown={nudge}
        onPointerDown={begin('move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        style={{ left: pct(region.x), top: pct(region.y), width: pct(region.width), height: pct(region.height) }}
        className="absolute cursor-move touch-none border-2 border-sign bg-sign/10 outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <span className="absolute top-0 left-0 bg-sign px-1.5 text-[11px] font-semibold text-sign-ink">facecam</span>
        <span
          aria-hidden
          onPointerDown={begin('resize')}
          className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize touch-none rounded-[2px] bg-sign"
        />
      </div>
    </div>
  )
}
