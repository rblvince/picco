import { useEffect, useRef, useState } from 'react'
import { api, type RunClip, type RunDetail } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { startPoll } from '../lib/poll.ts'
import { useAsync } from '../lib/useAsync.ts'
import { ActivityChart } from './ActivityChart.tsx'
import { ClipCard } from './ClipCard.tsx'
import { ErrorNote, Panel } from './ui.tsx'

const RENDER_POLL_MS = 3000
/** Consecutive failed polls before the page admits it has lost the server. */
const POLL_FAILURES_SHOWN = 3

export function RunPage({ id }: { readonly id: string }) {
  const loaded = useAsync(() => api.getRun(id))
  const [edited, setEdited] = useState<RunDetail | null>(null)
  const run = edited ?? loaded.data
  const anyRendering = run?.clips.some((clip) => clip.rendering) ?? false
  /** Bumped by every local change, so a poll answer requested earlier cannot roll it back. */
  const generation = useRef(0)
  const [pollFailures, setPollFailures] = useState(0)

  /** Follows renders started elsewhere until the server reports them done. */
  useEffect(() => {
    if (!anyRendering) return
    return startPoll({
      fetch: () => api.getRun(id),
      onData: setEdited,
      onFailures: setPollFailures,
      generation: () => generation.current,
      intervalMs: RENDER_POLL_MS,
    })
  }, [anyRendering, id])

  if (loaded.error) return <ErrorNote>{loaded.error}</ErrorNote>
  if (!run) return <p className="text-sm text-zinc-400">Caricamento…</p>

  const replaceClip = (clip: RunClip) => {
    generation.current += 1
    setEdited((current) => {
      const base = current ?? run
      return { ...base, clips: base.clips.map((c) => (c.rank === clip.rank ? clip : c)) }
    })
  }

  const approved = run.clips.filter((clip) => clip.status === 'approved').length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <a href="#/" className="text-sm text-zinc-400 hover:text-zinc-200">
            ← Tutte le analisi
          </a>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{run.streamer ?? 'Streamer sconosciuto'}</h1>
          <p className="font-mono text-xs text-zinc-400">
            VOD {run.vodId ?? '—'} · {formatClock(run.durationSeconds)}
          </p>
        </div>
        <p className="text-sm text-zinc-400 tabular-nums">
          {approved} di {run.clips.length} clip approvate
        </p>
      </div>

      {anyRendering && pollFailures >= POLL_FAILURES_SHOWN && (
        <ErrorNote>Non riesco a contattare Picco per aggiornare il render in corso. Riprovo ogni 3 secondi.</ErrorNote>
      )}

      <Panel title="Attività della chat">
        <ActivityChart run={run} />
      </Panel>

      {run.clips.length === 0 ? (
        <p className="text-sm text-zinc-400">Nessun picco abbastanza netto in questa live.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {run.clips.map((clip) => (
            <ClipCard key={clip.rank} runId={run.id} streamer={run.streamer} clip={clip} onChange={replaceClip} />
          ))}
        </div>
      )}
    </div>
  )
}
