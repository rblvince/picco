import type { PublishJob, RunClip } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { REJECT_REASON_LABELS } from '../lib/labels.ts'
import { clipHref } from '../lib/route.ts'
import { clipFlags, type ClipFlags } from '../lib/workflow.ts'

interface ClipRailProps {
  readonly runId: string
  readonly clips: readonly RunClip[]
  readonly jobs: Readonly<Record<number, PublishJob>>
  readonly selected: number
}

const LIGHTS: readonly { readonly key: keyof ClipFlags; readonly label: string }[] = [
  { key: 'approved', label: 'approvata' },
  { key: 'subtitled', label: 'sottotitoli' },
  { key: 'captioned', label: 'didascalia' },
  { key: 'sent', label: 'inviata' },
]

/** Every clip of the run as a departures row: number, time, score and four status lights. */
export function ClipRail({ runId, clips, jobs, selected }: ClipRailProps) {
  return (
    <nav aria-label="Clip della live" className="min-w-0 lg:sticky lg:top-[7.5rem] lg:max-h-[calc(100vh-8.5rem)] lg:overflow-y-auto">
      <ol className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {clips.map((clip) => {
          const flags = clipFlags(clip, jobs[clip.rank])
          const active = clip.rank === selected
          const done = LIGHTS.filter(({ key }) => flags[key]).map(({ label }) => label)
          return (
            <li key={clip.rank} className="shrink-0">
              <a
                href={clipHref(runId, clip.rank)}
                aria-current={active ? 'page' : undefined}
                aria-label={`Clip ${clip.rank}, ${formatClock(clip.peakAt)}${done.length ? `: ${done.join(', ')}` : ''}${clip.status === 'rejected' ? `, scartata${clip.reasons.length ? `: ${clip.reasons.map((r) => REJECT_REASON_LABELS[r].toLowerCase()).join(', ')}` : ''}` : ''}`}
                className={`grid w-44 grid-cols-[auto_1fr] items-center gap-x-3 rounded-[4px] px-3 py-2.5 transition-colors lg:w-full ${
                  active ? 'bg-sign text-sign-ink' : 'bg-hall-2 text-ink hover:bg-hall-3'
                } ${clip.status === 'rejected' && !active ? 'opacity-55' : ''}`}
              >
                <span className="row-span-2 font-mono text-2xl leading-none font-semibold tabular-nums">{String(clip.rank).padStart(2, '0')}</span>
                <span className={`flex justify-between font-mono text-xs tabular-nums ${active ? 'text-sign-ink/80' : 'text-ink-2'}`}>
                  <span>{formatClock(clip.peakAt)}</span>
                  <span>{clip.score.toFixed(1)}</span>
                </span>
                <span className="mt-1.5 flex gap-1" aria-hidden="true">
                  {LIGHTS.map(({ key, label }) => (
                    <span
                      key={key}
                      title={label}
                      className={`h-1.5 flex-1 rounded-[1px] ${flags[key] ? (active ? 'bg-sign-ink' : 'bg-go') : active ? 'bg-sign-ink/20' : 'bg-line'}`}
                    />
                  ))}
                </span>
              </a>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 hidden text-xs leading-relaxed text-ink-3 lg:block">
        Spie: approvata · sottotitoli · didascalia · inviata
      </p>
    </nav>
  )
}
