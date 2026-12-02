import { activityPath, clipBand } from '../lib/chart.ts'
import { formatClock } from '../lib/format.ts'
import { clipHref } from '../lib/route.ts'
import type { RunDetail } from '../lib/api.ts'

const WIDTH = 1000
const HEIGHT = 64
const LABEL_SPACE = 16
const TICKS = 6
/** Narrow clips still get a band wide enough to click. */
const MIN_BAND = 6

interface ActivityChartProps {
  readonly run: RunDetail
  readonly selected: number | null
}

/** Chat activity across the whole live; each clip is a band that opens it. */
export function ActivityChart({ run, selected }: ActivityChartProps) {
  const path = activityPath(run.buckets, run.bucketSeconds, run.durationSeconds, { width: WIDTH, height: HEIGHT })
  const ticks = Array.from({ length: TICKS + 1 }, (_, i) => (run.durationSeconds * i) / TICKS)

  return (
    <figure className="rounded-[6px] bg-hall-2 px-4 pt-3 pb-2">
      <figcaption className="mb-1 flex items-baseline justify-between gap-3 text-xs text-ink-3">
        <span>
          <span className="font-semibold text-ink-2">Attività della chat</span> · chatter unici + hype ogni {run.bucketSeconds}s
        </span>
        <span className="hidden sm:inline">Le bande gialle sono le clip: un clic per aprirle</span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT + LABEL_SPACE}`} className="h-auto w-full overflow-visible">
        <title>{`Attività della chat su ${formatClock(run.durationSeconds)} di live, ${run.clips.length} clip`}</title>
        {path && <path d={path} className="fill-ink-3/20 stroke-ink-3" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        <line x1={0} x2={WIDTH} y1={HEIGHT} y2={HEIGHT} className="stroke-line" vectorEffect="non-scaling-stroke" />
        {run.clips.map((clip) => {
          const band = clipBand(clip, run.durationSeconds, WIDTH)
          const width = Math.max(band.width, MIN_BAND)
          const active = clip.rank === selected
          return (
            <a
              key={clip.rank}
              href={clipHref(run.id, clip.rank)}
              aria-label={`Clip ${clip.rank}, a ${formatClock(clip.peakAt)}`}
              aria-current={active ? 'true' : undefined}
              className="group outline-none"
            >
              <rect
                x={band.x + band.width / 2 - width / 2}
                y={0}
                width={width}
                height={HEIGHT}
                className={`transition-colors ${active ? 'fill-sign/45' : 'fill-sign/15 group-hover:fill-sign/30 group-focus-visible:fill-sign/40'}`}
              />
              <rect
                x={band.x + band.width / 2 - width / 2}
                y={HEIGHT - 3}
                width={width}
                height={3}
                className={active ? 'fill-sign' : 'fill-sign/60'}
              />
            </a>
          )
        })}
        {ticks.map((t, i) => (
          <text
            key={i}
            x={(i / TICKS) * WIDTH}
            y={HEIGHT + 13}
            textAnchor={i === 0 ? 'start' : i === TICKS ? 'end' : 'middle'}
            className="fill-ink-3 text-[11px]"
          >
            {formatClock(t)}
          </text>
        ))}
      </svg>
    </figure>
  )
}
