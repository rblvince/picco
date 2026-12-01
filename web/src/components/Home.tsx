import { useCallback, useState, type FormEvent } from 'react'
import { api, errorMessage, type Job, type LayoutInput } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { canStartJob } from '../lib/jobs.ts'
import { type LayoutKind } from '../lib/labels.ts'
import { DEFAULT_FACECAM } from '../lib/region.ts'
import { runHref } from '../lib/route.ts'
import { useAsync } from '../lib/useAsync.ts'
import { JobPanel } from './JobPanel.tsx'
import { LayoutPicker } from './LayoutPicker.tsx'
import { TikTokPanel } from './TikTokPanel.tsx'
import { Button, ErrorNote, Panel } from './ui.tsx'

const toLayout = (kind: LayoutKind): LayoutInput => (kind === 'facecam' ? { kind, cam: DEFAULT_FACECAM } : { kind })

export function Home() {
  const runs = useAsync(api.listRuns)
  const [job, setJob] = useState<Job | null>(null)
  const { reload } = runs
  const finishJob = useCallback(
    (finished: Job) => {
      setJob(finished)
      reload()
    },
    [reload],
  )

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-6">
        <Panel title="Nuova analisi">
          <NewRunForm onStarted={setJob} disabled={!canStartJob(job)} />
        </Panel>
        {job && (
          <Panel title="Lavorazione">
            <JobPanel key={job.id} initial={job} onFinished={finishJob} />
          </Panel>
        )}
        <Panel title="TikTok">
          <TikTokPanel />
        </Panel>
      </div>
      <Panel title="Analisi salvate">
        {runs.error && <ErrorNote>{runs.error}</ErrorNote>}
        {runs.loading && !runs.data && <p className="text-sm text-zinc-400">Caricamento…</p>}
        {runs.data?.length === 0 && (
          <p className="text-sm text-zinc-400">
            Nessuna analisi ancora. Incolli il link di un VOD Twitch per iniziare.
          </p>
        )}
        <ul className="divide-y divide-zinc-800">
          {runs.data?.map((run) => (
            <li key={run.id}>
              <a href={runHref(run.id)} className="flex items-center gap-4 py-3 transition hover:text-peak">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{run.streamer ?? 'Streamer sconosciuto'}</p>
                  <p className="truncate font-mono text-xs text-zinc-400">{run.id}</p>
                </div>
                <div className="text-right text-xs text-zinc-400 tabular-nums">
                  <p>{formatClock(run.durationSeconds)} di live</p>
                  <p>
                    {run.approvedCount}/{run.clipCount} approvate
                  </p>
                </div>
              </a>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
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
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm text-zinc-300">Link o ID del VOD Twitch</span>
        <input
          required
          maxLength={200}
          value={vod}
          onChange={(e) => setVod(e.target.value)}
          placeholder="https://www.twitch.tv/videos/2001234567"
          className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm focus:border-peak focus-visible:outline-offset-0"
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm text-zinc-300">Clip da estrarre: {top}</span>
        <input
          type="range"
          min={1}
          max={20}
          value={top}
          onChange={(e) => setTop(Number(e.target.value))}
          className="w-full accent-(--color-peak)"
        />
      </label>
      <div className="space-y-1.5">
        <span className="text-sm text-zinc-300">Formato</span>
        <LayoutPicker name="new-run-layout" value={layout} onChange={setLayout} />
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" tone="primary" disabled={busy || disabled}>
        {busy ? 'Avvio…' : 'Trova i picchi'}
      </Button>
    </form>
  )
}
