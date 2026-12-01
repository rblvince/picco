import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { addCut, cutTouches, type Span } from '../../../src/core/cuts.ts'

/** Same ceiling as the server (MAX_CUTS in schemas.ts). */
const MAX_CUTS = 20
import { formatPrecise } from '../lib/format.ts'
import { TRIM_STEP_SECONDS, nudgeRange, rangePercent, type Handle, type TrimLimits, type TrimRange } from '../lib/workflow.ts'
import { Icon } from './icons.tsx'
import { Button } from './ui.tsx'

/** Dragging snaps to tenths of a second, the precision shown on the labels. */
const SNAP = 10
const snap = (seconds: number): number => Math.round(seconds * SNAP) / SNAP

interface TrimStripProps {
  readonly range: TrimRange
  readonly limits: TrimLimits
  readonly peakAt: number
  readonly disabled: boolean
  readonly onChange: (range: TrimRange) => void
  /** Parts removed from the clip, in VOD seconds. */
  readonly cuts: readonly Span[]
  /** Cuts only exist in the 9:16 render. */
  readonly canCut: boolean
  readonly onCuts: (cuts: Span[]) => void
}

const HANDLE_LABELS: Record<Handle, string> = { start: 'Inizio', end: 'Fine' }

/** The source span as a track: the kept range in yellow, the peak marked, two draggable handles. */
export function TrimStrip({ range, limits, peakAt, disabled, onChange, cuts, canCut, onCuts }: TrimStripProps) {
  const track = useRef<HTMLDivElement>(null)
  const dragging = useRef<Handle | null>(null)
  const [drawing, setDrawing] = useState<Span | null>(null)
  /** Mirrors `drawing` so pointerup sees the last move even before React re-renders. */
  const drawn = useRef<Span | null>(null)
  const cutting = canCut && !disabled && cuts.length < MAX_CUTS
  const draw = (span: Span | null) => {
    drawn.current = span
    setDrawing(span)
  }
  const pos = (time: number): string => `${rangePercent(time, limits.min, limits.max)}%`

  const move = (handle: Handle, target: number) => {
    const current = handle === 'start' ? range.start : range.end
    onChange(nudgeRange(range, handle, snap(target) - current, limits))
  }

  const timeAt = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect()
    if (!box || box.width === 0) return limits.min
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width))
    return limits.min + ratio * (limits.max - limits.min)
  }

  const onPointerDown = (handle: Handle) => (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return
    dragging.current = handle
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) move(dragging.current, timeAt(event.clientX))
  }
  const onPointerUp = () => {
    dragging.current = null
  }

  /** Dragging across the kept range marks a part to cut out. */
  const onTrackDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!cutting || event.target !== event.currentTarget || event.button !== 0 || !event.isPrimary) return
    const at = snap(timeAt(event.clientX))
    draw({ start: at, end: at })
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onTrackMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drawn.current
    if (current) draw({ ...current, end: snap(timeAt(event.clientX)) })
  }
  const onTrackUp = () => {
    const current = drawn.current
    if (current) onCuts(addCut(cuts, current, range.start, range.end))
    draw(null)
  }
  const removeCut = (index: number) => onCuts(cuts.filter((_, i) => i !== index))

  const band = (span: Span, key: string, pending = false) => {
    const from = Math.min(span.start, span.end)
    const to = Math.max(span.start, span.end)
    return (
      <div
        key={key}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 bg-[repeating-linear-gradient(135deg,rgb(239_68_68/0.55)_0_6px,rgb(239_68_68/0.25)_6px_12px)] ${pending ? 'opacity-70' : ''} ${canCut ? '' : 'grayscale'}`}
        style={{ left: pos(from), width: `calc(${pos(to)} - ${pos(from)})` }}
      />
    )
  }

  const onKeyDown = (handle: Handle) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : 0
    if (step === 0) return
    // Handled here: the page-level shortcut must not move the other handle too.
    event.preventDefault()
    onChange(nudgeRange(range, handle, step * TRIM_STEP_SECONDS, limits))
  }

  const handle = (which: Handle) => {
    const value = which === 'start' ? range.start : range.end
    const [min, max] = which === 'start' ? [limits.min, range.end - limits.minLength] : [range.start + limits.minLength, limits.max]
    return (
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${HANDLE_LABELS[which]} della clip`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={formatPrecise(value)}
        aria-disabled={disabled}
        onPointerDown={onPointerDown(which)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown(which)}
        style={{ left: pos(value) }}
        className={`absolute inset-y-0 z-10 flex w-5 -translate-x-1/2 touch-none items-center justify-center outline-none ${disabled ? 'cursor-not-allowed' : 'cursor-ew-resize'} group`}
      >
        <span className="h-full w-1.5 rounded-[2px] bg-sign ring-offset-2 ring-offset-hall-2 group-hover:bg-sign-hover group-focus-visible:ring-2 group-focus-visible:ring-ink" />
      </div>
    )
  }

  const nudge = (which: Handle, direction: 1 | -1) => (
    <Button
      size="sm"
      tone="quiet"
      disabled={disabled}
      aria-label={`${HANDLE_LABELS[which]} ${direction < 0 ? 'indietro' : 'avanti'} di ${TRIM_STEP_SECONDS} secondi`}
      onClick={() => onChange(nudgeRange(range, which, direction * TRIM_STEP_SECONDS, limits))}
      className="px-2 font-mono tabular-nums"
    >
      {direction < 0 ? '−' : '+'}
      {TRIM_STEP_SECONDS}
    </Button>
  )

  const readout = (which: Handle) => (
    <div className={`flex items-center gap-1 ${which === 'end' ? 'justify-end' : ''}`}>
      <span className="text-xs text-ink-3">{HANDLE_LABELS[which]}</span>
      {nudge(which, -1)}
      <span className="min-w-[4.5rem] text-center font-mono text-sm text-ink tabular-nums">{formatPrecise(which === 'start' ? range.start : range.end)}</span>
      {nudge(which, 1)}
    </div>
  )

  return (
    <div className={`space-y-2 rounded-[6px] bg-hall-2 p-3 ${disabled ? 'opacity-60' : ''}`}>
      <div
        ref={track}
        onPointerDown={onTrackDown}
        onPointerMove={onTrackMove}
        onPointerUp={onTrackUp}
        onPointerCancel={() => draw(null)}
        className={`relative h-12 touch-none rounded-[4px] bg-hall ${cutting ? 'cursor-crosshair' : ''}`}
      >
        <div
          className="pointer-events-none absolute inset-y-0 bg-sign/20"
          style={{ left: pos(range.start), width: `calc(${pos(range.end)} - ${pos(range.start)})` }}
        />
        {cuts.map((cut, i) => (cutTouches(cut, range.start, range.end) ? band(cut, `cut-${i}`) : null))}
        {drawing && band(drawing, 'drawing', true)}
        <div className="pointer-events-none absolute inset-y-1 w-px bg-ink/70" style={{ left: pos(peakAt) }} aria-hidden="true">
          <span className="absolute -top-1 left-1/2 size-2 -translate-x-1/2 rotate-45 bg-ink" />
        </div>
        {handle('start')}
        {handle('end')}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {readout('start')}
        {readout('end')}
      </div>
      {cuts.length > 0 && (
        <ul aria-label="Parti tagliate" className="flex flex-wrap gap-2">
          {cuts.map((cut, i) => (
            <li key={`${cut.start}-${cut.end}`} className="flex items-center gap-1 rounded-[4px] bg-hall py-0.5 pl-2 pr-0.5 font-mono text-xs text-ink-2 tabular-nums">
              <span
                className={canCut && cutTouches(cut, range.start, range.end) ? '' : 'line-through'}
                title={cutTouches(cut, range.start, range.end) ? undefined : 'Fuori dall’intervallo: non conta finché non lo riallarghi'}
              >
                {formatPrecise(cut.start)} – {formatPrecise(cut.end)}
              </span>
              <Button size="sm" tone="quiet" disabled={disabled} aria-label={`Ripristina la parte ${formatPrecise(cut.start)} – ${formatPrecise(cut.end)}`} onClick={() => removeCut(i)} className="px-1.5">
                ×
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-1.5 text-xs text-ink-3">
        <Icon name="keyboard" className="size-3.5" />
        Frecce: inizio · Maiusc + frecce: fine · il rombo bianco è il picco della chat
      </p>
      <p className="text-xs text-ink-3">
        {canCut
          ? 'Trascina sulla barra per togliere una parte: le zone rosse saltano nel render, il resto si unisce.'
          : 'I tagli valgono solo nei formati 9:16: scegli un formato verticale per usarli.'}
        {canCut && cuts.length >= MAX_CUTS && ` Massimo ${MAX_CUTS} tagli: ripristinane uno per aggiungerne altri.`}
      </p>
    </div>
  )
}
