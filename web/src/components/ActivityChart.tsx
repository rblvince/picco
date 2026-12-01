import { activityPath, clipBand } from '../lib/chart.ts'
import { formatClock } from '../lib/format.ts'
import type { RunDetail } from '../lib/api.ts'

const WIDTH = 1000
const HEIGHT = 160
const TICKS = 6

export function ActivityChart({ run }: { readonly run: RunDetail }) {
  const path = activityPath(run.buckets, run.bucketSeconds, run.durationSeconds, { width: WIDTH, height: HEIGHT })
  const ticks = Array.from({ length: TICKS + 1 }, (_, i) => (run.durationSeconds * i) / TICKS)

  return (
    <figure>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT + 22}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Attività della chat su ${formatClock(run.durationSeconds)} di live, ${run.clips.length} clip evidenziate`}
      >
        {run.clips.map((clip) => {
          const band = clipBand(clip, run.durationSeconds, WIDTH)
          return (
            <g key={clip.rank}>
              <rect x={band.x} y={0} width={Math.max(band.width, 2)} height={HEIGHT} className="fill-peak/15" />
              <text x={band.x + band.width / 2} y={12} textAnchor="middle" className="fill-peak text-[11px] font-semibold">
                {clip.rank}
              </text>
            </g>
          )
        })}
        {path && <path d={path} className="fill-zinc-400/25 stroke-zinc-300" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        <line x1={0} x2={WIDTH} y1={HEIGHT} y2={HEIGHT} className="stroke-zinc-700" />
        {ticks.map((t, i) => (
          <text
            key={i}
            x={(i / TICKS) * WIDTH}
            y={HEIGHT + 16}
            textAnchor={i === 0 ? 'start' : i === TICKS ? 'end' : 'middle'}
            className="fill-zinc-400 text-[11px] tabular-nums"
          >
            {formatClock(t)}
          </text>
        ))}
      </svg>
      <figcaption className="mt-2 text-xs text-zinc-400">
        Chatter unici + messaggi di hype ogni {run.bucketSeconds}s. Le bande rosa sono le clip.
      </figcaption>
    </figure>
  )
}
