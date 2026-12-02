import type { Layer, Span } from '../../../../src/core/edl/types.ts'
import { formatPrecise } from '../../lib/format.ts'
import { layerKeyframes } from '../../lib/editor/timeline.ts'

type Props = {
  readonly layer: Layer
  /** The clip's range: a layer without its own span shows across all of it. */
  readonly range: Span
  readonly percent: (t: number) => number
  readonly onSeek: (t: number) => void
}

const KIND_LABELS: Readonly<Record<Layer['kind'], string>> = {
  video: 'Video',
  backdrop: 'Sfondo',
  rect: 'Forma',
  text: 'Testo',
}

/** One layer's row: where it shows, and its keyframes as diamonds that move the playhead there. */
export function TimelineTrack({ layer, range, percent, onSeek }: Props) {
  const visible = layer.visible ?? range
  const left = percent(visible.start)
  const width = percent(visible.end) - left
  return (
    <div className="contents">
      <p className="truncate py-1 pr-2 text-xs text-ink-2" title={layer.name}>
        <span className="text-ink-3">{KIND_LABELS[layer.kind]} · </span>
        {layer.name}
      </p>
      <div className="relative h-6 rounded-[3px] bg-hall">
        <span
          className={`absolute inset-y-1 rounded-[2px] ${layer.locked ? 'bg-ink-3/30' : 'bg-ink-3/50'}`}
          style={{ left: `${left}%`, width: `${width}%` }}
        />
        {layerKeyframes(layer).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => onSeek(t)}
            aria-label={`Keyframe di ${layer.name} a ${formatPrecise(t)}`}
            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-sign outline-none hover:scale-125 focus-visible:ring-2 focus-visible:ring-ink"
            style={{ left: `${percent(t)}%` }}
          />
        ))}
      </div>
    </div>
  )
}
