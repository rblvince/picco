import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage, type Job, type LayoutInput, type RunSummary } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { canStartJob, runningJob } from '../lib/jobs.ts'
import { layoutInput, type LayoutKind } from '../lib/labels.ts'
import { DEFAULT_FACECAM } from '../lib/region.ts'
import { runHref } from '../lib/route.ts'
import { useAsync } from '../lib/useAsync.ts'
import { Icon, Pictogram } from './icons.tsx'
import { JobPanel } from './JobPanel.tsx'
import { LayoutPicker } from './LayoutPicker.tsx'
import { TikTokPanel } from './TikTokPanel.tsx'
import { Button, ErrorNote, Panel } from './ui.tsx'

const toLayout = (kind: LayoutKind): LayoutInput => layoutInput(kind, DEFAULT_FACECAM)

const DATE = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : DATE.format(date)
}

export function Home() {
  const runs = useAsync(api.listRuns)
  const [job, setJob] = useState<Job | null>(null)
  const { reload } = runs

  // After a reload the page forgets the analysis it started: ask the server for the one still running.
  useEffect(() => {
    let active = true
    api.listJobs().then(
      (jobs) => {
        const running = runningJob(jobs)
        if (active && running) setJob((current) => current ?? running)
      },
      () => {
        // The job panel is a convenience: the server still refuses a second analysis with a clear error.
      },
    )
    return () => {
      active = false
    }
  }, [])
  const finishJob = useCallback(
    (finished: Job) => {
      setJob(finished)
      reload()
    },
    [reload],
  )

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
      <div className="space-y-6 lg:sticky lg:top-20">
        <section className="rounded-[6px] bg-hall-2 p-5">
          <div className="mb-5 flex items-center gap-3">
            <Pictogram name="plane" />
            <h1 className="text-2xl font-semibold tracking-tight">Nuova analisi</h1>
          </div>
          <NewRunForm onStarted={setJob} disabled={!canStartJob(job)} />
        </section>
        {job && (
          <Panel title="Lavorazione">
            <JobPanel key={job.id} initial={job} onFinished={finishJob} />
          </Panel>
        )}
        <Panel title="TikTok">
          <TikTokPanel />
        </Panel>
      </div>

      <section aria-labelledby="runs-title">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="runs-title" className="text-2xl font-semibold tracking-tight">
            Analisi salvate
          </h2>
          {runs.data && runs.data.length > 0 && <p className="text-sm text-ink-3">{runs.data.length} in archivio</p>}
        </div>
        {runs.error && (
          <div className="space-y-2">
            <ErrorNote>{runs.error}</ErrorNote>
            <Button size="sm" onClick={reload}>
              Riprova
            </Button>
          </div>
        )}
        {runs.loading && !runs.data && <p className="py-6 text-ink-3">Caricamento delle analisi…</p>}
        {runs.data?.length === 0 && (
          <p className="rounded-[6px] bg-hall-2 p-6 text-ink-2">
            Nessuna analisi ancora. Incolli a sinistra il link di un VOD Twitch: Picco trova i picchi della chat e taglia le clip.
          </p>
        )}
        {runs.data && runs.data.length > 0 && <RunBoard runs={runs.data} />}
      </section>
    </div>
  )
}

/** Departures board: one row per saved analysis, newest first (server order). */
function RunBoard({ runs }: { readonly runs: readonly RunSummary[] }) {
  return (
    <ol className="overflow-hidden rounded-[6px] bg-hall-2">
      <li aria-hidden className="hidden grid-cols-[7.5rem_minmax(0,1fr)_6rem_9rem_1.5rem] gap-4 border-b border-line px-4 py-2 text-xs text-ink-3 sm:grid">
        <span>Data</span>
        <span>Streamer</span>
        <span>Live</span>
        <span>Approvate</span>
        <span />
      </li>
      {runs.map((run) => (
        <li key={run.id} className="border-b border-line/60 last:border-b-0">
          <a
            href={runHref(run.id)}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 transition-colors hover:bg-hall-3 sm:grid-cols-[7.5rem_minmax(0,1fr)_6rem_9rem_1.5rem]"
          >
            <span className="order-2 text-sm text-ink-3 sm:order-none">{formatDate(run.createdAt)}</span>
            <span className="order-1 truncate text-lg font-semibold sm:order-none">{run.streamer ?? 'Streamer sconosciuto'}</span>
            <span className="hidden text-sm text-ink-2 sm:block">{formatClock(run.durationSeconds)}</span>
            <Progress done={run.approvedCount} total={run.clipCount} />
            <Icon name="arrowRight" className="hidden size-5 text-ink-3 transition-colors group-hover:text-sign sm:block" />
          </a>
        </li>
      ))}
    </ol>
  )
}

function Progress({ done, total }: { readonly done: number; readonly total: number }) {
  return (
    <span className="order-3 flex items-center gap-2 text-sm text-ink-2 sm:order-none">
      <span aria-hidden className="flex gap-0.5">
        {Array.from({ length: Math.min(total, 12) }, (_, i) => (
          <span key={i} className={`h-3 w-1.5 rounded-[1px] ${i < done ? 'bg-go' : 'bg-line'}`} />
        ))}
      </span>
      <span>
        {done}/{total}
      </span>
    </span>
  )
}

interface NewRunFormProps {
  readonly onStarted: (job: Job) => void
  readonly disabled: boolean
}

function NewRunForm({ onStarted, disabled }: NewRunFormProps) {
  const [vod, setVod] = useState('')
  const [top, setTop] = useState(5)
  const [layout, setLayout] = useState<LayoutKind>('blur')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onStarted(await api.startJob({ vod: vod.trim(), top, layout: toLayout(layout) }))
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <label className="block space-y-1.5">
        <span className="text-sm text-ink-2">Link o ID del VOD Twitch</span>
        <input
          required
          maxLength={200}
          value={vod}
          onChange={(e) => setVod(e.target.value)}
          placeholder="https://www.twitch.tv/videos/2001234567"
          className="h-11 w-full rounded-[4px] border border-line bg-hall px-3 text-[0.9375rem] placeholder:text-ink-3/70 focus:border-sign focus-visible:outline-offset-0"
        />
      </label>
      <label className="block space-y-1.5">
        <span className="flex justify-between text-sm text-ink-2">
          <span>Clip da estrarre</span>
          <span className="font-semibold text-ink">{top}</span>
        </span>
        <input
          type="range"
          min={1}
          max={20}
          value={top}
          onChange={(e) => setTop(Number(e.target.value))}
          className="w-full accent-(--color-sign)"
        />
      </label>
      <div className="space-y-1.5">
        <span className="text-sm text-ink-2">Formato</span>
        <LayoutPicker name="new-run-layout" value={layout} onChange={setLayout} />
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {disabled && <p className="text-sm text-ink-3">Un&apos;analisi è già in corso: attenda che finisca.</p>}
      <Button type="submit" tone="sign" size="lg" className="w-full justify-between" disabled={busy || disabled}>
        {busy ? 'Avvio…' : 'Trova i picchi'}
        <Icon name="arrowRight" className="size-5" />
      </Button>
    </form>
  )
}
