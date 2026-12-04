import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { bladeSegments, removeBlade, setRange } from '../../../../src/core/edl/ops.ts'
import { extentOf, gapsOf, isChronological } from '../../../../src/core/edl/segments.ts'
import type { ClipProject, Span } from '../../../../src/core/edl/types.ts'
import { formatClock, formatPrecise } from '../../lib/format.ts'
import { restoreCut, rulerTicks, snap, snapTargets, timeAt, type ChatActivity } from '../../lib/editor/timeline.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { TimelineTrack } from './TimelineTrack.tsx'

type Edge = 'start' | 'end'

type Props = {
  readonly project: ClipProject
  readonly chat: ChatActivity
  readonly transport: Transport
  readonly history: Pick<ProjectHistory, 'apply' | 'preview' | 'commit' | 'cancel'>
  /** The blade segment Canc removes; null means the one under the playhead. */
  readonly selected: Span | null
  readonly onSelect: (segment: Span | null) => void
  readonly disabled: boolean
  /** Cuts «Sgrossa» proposes, marked over the clip until they are applied or dropped. */
  readonly proposed?: readonly Span[]
}

const NO_PROPOSED: readonly Span[] = []
/** A focused in/out handle moves this far per arrow press. */
const HANDLE_STEP = 0.5
const EDGE_LABELS: Readonly<Record<Edge, string>> = { start: 'Inizio della clip', end: 'Fine della clip' }
const sameSpan = (a: Span | null, b: Span): boolean => a !== null && a.start === b.start && a.end === b.end

/**
 * The timeline over the whole source (spec §7.3): ruler, the clip's range with its in/out handles, cuts,
 * blades and segments, then one row per layer. Dragging the track moves the playhead; ⇧ turns snapping off.
 */
export function Timeline({ project, chat, transport, history, selected, onSelect, disabled, proposed = NO_PROPOSED }: Props) {
  const track = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const scrubbing = useRef(false)
  const dragging = useRef<{ readonly edge: Edge; readonly from: number } | null>(null)
  const { source } = project
  const range = extentOf(project)
  const view = useMemo(() => ({ start: source.start, end: source.end }), [source.start, source.end])
  const length = view.end - view.start
  const percent = useCallback((t: number) => ((t - view.start) / length) * 100, [view.start, length])
  const targets = useMemo(() => snapTargets(project, chat), [project, chat])

  // The playhead moves on every painted frame without re-rendering the timeline.
  useEffect(() => {
    const move = (): void => {
      if (playhead.current) playhead.current.style.left = `${percent(transport.vod())}%`
    }
    move()
    return transport.subscribe(move)
  }, [transport, percent])

  /** Source seconds under the pointer, snapped unless ⇧ is held; `skip` leaves out the edge being dragged. */
  const pointerTime = (event: PointerEvent, skip?: number): number => {
    const element = track.current
    if (!element) return view.start
    const box = element.getBoundingClientRect()
    const t = timeAt(event.clientX, box, view)
    if (event.shiftKey) return t
    const pool = skip === undefined ? targets : targets.filter((target) => target !== skip)
    return snap(t, pool, length / Math.max(1, box.width))
  }

  const startScrub = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    scrubbing.current = true
    transport.stop()
    transport.seek(pointerTime(event))
    onSelect(null)
  }
  const moveScrub = (event: PointerEvent<HTMLDivElement>): void => {
    if (scrubbing.current) transport.seek(pointerTime(event))
  }
  const endScrub = (): void => {
    scrubbing.current = false
  }

  const startDrag = (edge: Edge) => (event: PointerEvent<HTMLButtonElement>): void => {
    if (disabled || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragging.current = { edge, from: range[edge] }
    transport.stop()
  }
  const moveDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragging.current
    if (!drag) return
    const t = pointerTime(event, drag.from)
    history.preview((current) => setRange(current, { ...extentOf(current), [drag.edge]: t }))
    transport.seek(t)
  }
  const endDrag = (keep: boolean) => (): void => {
    if (!dragging.current) return
    dragging.current = null
    if (keep) history.commit()
    else history.cancel()
  }
  const nudge = (edge: Edge) => (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const delta = event.key === 'ArrowLeft' ? -HANDLE_STEP : HANDLE_STEP
    history.apply((current) => setRange(current, { ...extentOf(current), [edge]: extentOf(current)[edge] + delta }))
  }

  const inside = { left: percent(range.start), right: 100 - percent(range.end) }

  return (
    <div className={`grid grid-cols-[7rem_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-[6px] bg-hall-2 p-3 select-none ${disabled ? 'opacity-60' : ''}`}>
      <span />
      <div className="relative h-4 font-mono text-[10px] text-ink-3 tabular-nums" aria-hidden="true">
        {rulerTicks(view).map((t) => (
          <span key={t} className="absolute -translate-x-1/2 border-l border-ink-3/40 pl-1" style={{ left: `${percent(t)}%` }}>
            {formatClock(t)}
          </span>
        ))}
      </div>

      <p className="py-3 text-xs font-semibold text-ink">Clip</p>
      <div
        ref={track}
        onPointerDown={startScrub}
        onPointerMove={moveScrub}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        className="relative h-12 cursor-text touch-none rounded-[4px] bg-hall"
      >
        <span className="pointer-events-none absolute inset-y-0 left-0 rounded-l-[4px] bg-black/55" style={{ width: `${inside.left}%` }} />
        <span className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[4px] bg-black/55" style={{ width: `${inside.right}%` }} />
        <span className="pointer-events-none absolute inset-y-0 border-y-2 border-sign/70" style={{ left: `${inside.left}%`, right: `${inside.right}%` }} />
        <span className="pointer-events-none absolute -top-1 h-2 w-0.5 bg-sign" style={{ left: `${percent(chat.peakAt)}%` }} title="Picco della chat" />

        {(isChronological(project) ? gapsOf(project) : []).map((cut) => (
          <button
            key={`${cut.start}-${cut.end}`}
            type="button"
            disabled={disabled}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => history.apply((current) => restoreCut(current, cut))}
            aria-label={`Ripristina il pezzo tolto da ${formatPrecise(cut.start)} a ${formatPrecise(cut.end)}`}
            title="Clic: rimetti questo pezzo"
            className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,rgb(239_68_68/0.55)_0_6px,rgb(239_68_68/0.25)_6px_12px)] outline-none focus-visible:ring-2 focus-visible:ring-ink"
            style={{ left: `${percent(cut.start)}%`, width: `${percent(cut.end) - percent(cut.start)}%` }}
          />
        ))}

        {proposed.map((cut) => (
          <span
            key={`proposed-${cut.start}-${cut.end}`}
            aria-hidden="true"
            title="Taglio proposto da «Sgrossa»"
            className="pointer-events-none absolute inset-y-1 rounded-[2px] border border-dashed border-sign bg-sign/20"
            style={{ left: `${percent(cut.start)}%`, width: `${percent(cut.end) - percent(cut.start)}%` }}
          />
        ))}

        {project.blades.map((t) => (
          <button
            key={t}
            type="button"
            disabled={disabled}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => history.apply((current) => removeBlade(current, t))}
            aria-label={`Togli la lama a ${formatPrecise(t)}`}
            title="Clic: togli la lama"
            className="group absolute inset-y-0 w-3 -translate-x-1/2 outline-none"
            style={{ left: `${percent(t)}%` }}
          >
            <span className="mx-auto block h-full w-0.5 bg-ink group-hover:bg-sign group-focus-visible:bg-sign" />
          </button>
        ))}

        {(['start', 'end'] as const).map((edge) => (
          <button
            key={edge}
            type="button"
            role="slider"
            data-arrows
            aria-label={EDGE_LABELS[edge]}
            aria-valuemin={source.start}
            aria-valuemax={source.end}
            aria-valuenow={range[edge]}
            aria-valuetext={formatPrecise(range[edge])}
            disabled={disabled}
            onPointerDown={startDrag(edge)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag(true)}
            onPointerCancel={endDrag(false)}
            onKeyDown={nudge(edge)}
            className={`group absolute inset-y-0 z-10 flex w-4 -translate-x-1/2 touch-none items-center justify-center outline-none ${disabled ? 'cursor-not-allowed' : 'cursor-ew-resize'}`}
            style={{ left: `${percent(range[edge])}%` }}
          >
            <span className="h-full w-1.5 rounded-[2px] bg-sign group-hover:bg-sign-hover group-focus-visible:ring-2 group-focus-visible:ring-ink" />
          </button>
        ))}

        <div ref={playhead} className="pointer-events-none absolute -inset-y-1 z-20 w-0.5 -translate-x-1/2 bg-ink" aria-hidden="true" />
      </div>

      <p className="py-0.5 text-xs text-ink-2">Pezzi</p>
      <div className="relative h-5">
        {bladeSegments(project).map((segment) => (
          <button
            key={`${segment.start}-${segment.end}`}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(sameSpan(selected, segment) ? null : segment)}
            aria-pressed={sameSpan(selected, segment)}
            aria-label={`Pezzo da ${formatPrecise(segment.start)} a ${formatPrecise(segment.end)}`}
            className="absolute inset-y-0 rounded-[3px] border border-hall-2 bg-hall-3 outline-none hover:bg-ink-3/40 focus-visible:ring-2 focus-visible:ring-ink aria-pressed:bg-sign/70"
            style={{ left: `${percent(segment.start)}%`, width: `${percent(segment.end) - percent(segment.start)}%` }}
          />
        ))}
      </div>

      {project.layers.map((layer) => (
        <TimelineTrack key={layer.id} layer={layer} range={range} percent={percent} onSeek={transport.seek} />
      ))}
    </div>
  )
}
