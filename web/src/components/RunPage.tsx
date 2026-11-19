import { useState } from 'react'
import { api, type RunClip, type RunDetail } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { useAsync } from '../lib/useAsync.ts'
import { ActivityChart } from './ActivityChart.tsx'
import { ClipCard } from './ClipCard.tsx'
import { ErrorNote, Panel } from './ui.tsx'

export function RunPage({ id }: { readonly id: string }) {
  const loaded = useAsync(() => api.getRun(id))
  const [edited, setEdited] = useState<RunDetail | null>(null)
  const run = edited ?? loaded.data

  if (loaded.error) return <ErrorNote>{loaded.error}</ErrorNote>
  if (!run) return <p className="text-sm text-zinc-500">Caricamento…</p>

  const replaceClip = (clip: RunClip) =>
    setEdited((current) => {
      const base = current ?? run
      return { ...base, clips: base.clips.map((c) => (c.rank === clip.rank ? clip : c)) }
    })

  const approved = run.clips.filter((clip) => clip.status === 'approved').length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <a href="#/" className="text-sm text-zinc-500 hover:text-zinc-300">
            ← Tutte le analisi
          </a>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{run.streamer ?? 'Streamer sconosciuto'}</h1>
          <p className="font-mono text-xs text-zinc-500">
            VOD {run.vodId ?? '—'} · {formatClock(run.durationSeconds)}
          </p>
        </div>
        <p className="text-sm text-zinc-400 tabular-nums">
          {approved} di {run.clips.length} clip approvate
        </p>
      </div>

      <Panel title="Attività della chat">
        <ActivityChart run={run} />
      </Panel>

      {run.clips.length === 0 ? (
        <p className="text-sm text-zinc-500">Nessun picco abbastanza netto in questa live.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {run.clips.map((clip) => (
            <ClipCard key={clip.rank} runId={run.id} clip={clip} onChange={replaceClip} />
          ))}
        </div>
      )}
    </div>
  )
}
