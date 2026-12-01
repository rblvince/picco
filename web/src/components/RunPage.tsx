import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type PublishJob, type RunClip, type RunDetail } from '../lib/api.ts'
import { errorMessage } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { isPublishActive } from '../lib/publish.ts'
import { startPoll } from '../lib/poll.ts'
import { clipHref } from '../lib/route.ts'
import { useAsync } from '../lib/useAsync.ts'
import { latestJobs, neighbour, runProgress } from '../lib/workflow.ts'
import { ActivityChart } from './ActivityChart.tsx'
import { ClipRail } from './ClipRail.tsx'
import { ClipWorkspace, type Draft } from './ClipWorkspace.tsx'
import { Icon } from './icons.tsx'
import { ErrorNote } from './ui.tsx'

const RENDER_POLL_MS = 3000
const PUBLISH_POLL_MS = 2000
/** Consecutive failed polls before the page admits it has lost the server. */
const POLL_FAILURES_SHOWN = 3

/** Connection state at a glance; the connect flow itself lives on the home page. */
function TikTokBadge() {
  const status = useAsync(api.tiktokStatus)
  const connected = status.data?.connected === true
  const label = status.loading ? 'TikTok…' : status.error ? 'TikTok: stato non disponibile' : connected ? 'TikTok collegato' : 'TikTok non collegato'
  return (
    <a
      href="#/"
      title={connected ? undefined : 'Colleghi TikTok dalla pagina iniziale'}
      className="inline-flex h-8 items-center gap-2 rounded-[4px] bg-hall-3 px-3 text-xs text-ink-2 transition-colors hover:text-ink"
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${connected ? 'bg-go' : status.loading ? 'bg-line-strong' : 'bg-stop'}`} />
      {label}
    </a>
  )
}

export function RunPage({ id, clip: routeClip }: { readonly id: string; readonly clip: number | null }) {
  const loaded = useAsync(() => api.getRun(id))
  const published = useAsync(api.listPublish)
  const [edited, setEdited] = useState<RunDetail | null>(null)
  const [jobOverlay, setJobOverlay] = useState<Readonly<Record<number, PublishJob>>>({})
  const run = edited ?? loaded.data
  const anyRendering = run?.clips.some((clip) => clip.rendering) ?? false
  /** Bumped by every local change, so a poll answer requested earlier cannot roll it back. */
  const generation = useRef(0)
  const [pollFailures, setPollFailures] = useState(0)

  /** Follows renders until the server reports them done. */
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

  const onJobChange = useCallback((job: PublishJob) => setJobOverlay((current) => ({ ...current, [job.rank]: job })), [])

  /** Unsaved edits per clip, so moving to another clip and back loses nothing. */
  const [drafts, setDrafts] = useState<Readonly<Record<number, Draft>>>({})
  const onDraftChange = useCallback((rank: number, draft: Draft | null) => {
    setDrafts((current) => {
      if ((current[rank] ?? null) === draft) return current
      const { [rank]: _dropped, ...rest } = current
      return draft === null ? rest : { ...rest, [rank]: draft }
    })
  }, [])

  /** Follows every send in progress, whichever clip is on screen. */
  const allJobs = run ? { ...latestJobs(published.data ?? [], run.id), ...jobOverlay } : {}
  const activeJobIds = Object.values(allJobs).filter((job) => isPublishActive(job.state)).map((job) => job.id)
  const activeKey = activeJobIds.join(',')
  const [publishPollError, setPublishPollError] = useState<string | null>(null)
  const [publishRetry, setPublishRetry] = useState(0)
  useEffect(() => {
    if (activeKey === '') return
    const ids = activeKey.split(',')
    const timer = window.setTimeout(() => {
      Promise.all(ids.map((jobId) => api.getPublish(jobId))).then(
        (next) => {
          next.forEach(onJobChange)
          setPublishPollError(null)
        },
        (reason: unknown) => {
          setPublishPollError(`Impossibile aggiornare lo stato dell'invio: ${errorMessage(reason)}`)
          setPublishRetry((n) => n + 1)
        },
      )
    }, PUBLISH_POLL_MS)
    return () => window.clearTimeout(timer)
  }, [activeKey, jobOverlay, publishRetry, onJobChange])

  if (loaded.error) return <ErrorNote>{loaded.error}</ErrorNote>
  if (!run) return <p className="text-sm text-ink-2">Caricamento…</p>

  const replaceClip = (clip: RunClip) => {
    generation.current += 1
    setEdited((current) => {
      const base = current ?? run
      return { ...base, clips: base.clips.map((c) => (c.rank === clip.rank ? clip : c)) }
    })
  }

  const jobs = allJobs
  const progress = runProgress(run.clips, jobs)
  const selected = run.clips.find((clip) => clip.rank === routeClip) ?? run.clips[0] ?? null
  const ranks = run.clips.map((clip) => clip.rank)
  const go = (rank: number | null) => (rank === null ? null : () => (window.location.hash = clipHref(run.id, rank)))

  return (
    <div className="space-y-5">
      <header className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line bg-hall/95 px-4 py-3 sm:-mx-6 sm:px-6">
        <div className="flex min-w-0 items-center gap-4">
          <a href="#/" className="inline-flex shrink-0 items-center gap-1.5 text-sm text-ink-2 hover:text-ink">
            <Icon name="arrowLeft" />
            Tutte le analisi
          </a>
          <div className="min-w-0">
            <h1 className="truncate text-lg leading-tight font-semibold text-ink">{run.streamer ?? 'Streamer sconosciuto'}</h1>
            <p className="font-mono text-xs text-ink-3 tabular-nums">
              VOD {run.vodId ?? '—'} · {formatClock(run.durationSeconds)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <p className="font-mono text-sm text-ink-2 tabular-nums">
            <span className="text-ink">{progress.sent}</span> di {progress.total} inviate
            <span className="text-ink-3"> · {progress.approved} approvate</span>
          </p>
          <TikTokBadge />
        </div>
      </header>

      {anyRendering && pollFailures >= POLL_FAILURES_SHOWN && (
        <ErrorNote>Non riesco a contattare Picco per aggiornare il render in corso. Riprovo ogni 3 secondi.</ErrorNote>
      )}
      {publishPollError && <ErrorNote>{publishPollError}</ErrorNote>}
      {published.error && <p className="text-xs text-ink-3">Stato invii non disponibile: {published.error}</p>}

      <ActivityChart run={run} selected={selected?.rank ?? null} />

      {selected === null ? (
        <p className="text-sm text-ink-2">Nessun picco abbastanza netto in questa live.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <ClipRail runId={run.id} clips={run.clips} jobs={jobs} selected={selected.rank} />
          <ClipWorkspace
            key={selected.rank}
            runId={run.id}
            streamer={run.streamer}
            clip={selected}
            total={run.clips.length}
            job={jobs[selected.rank] ?? null}
            onChange={replaceClip}
            onJobChange={onJobChange}
            savedDraft={drafts[selected.rank] ?? null}
            onDraftChange={onDraftChange}
            onPrev={go(neighbour(ranks, selected.rank, -1))}
            onNext={go(neighbour(ranks, selected.rank, 1))}
          />
        </div>
      )}
    </div>
  )
}
