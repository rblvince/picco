import { useEffect, useState } from 'react'
import { api, errorMessage, type Job } from '../lib/api.ts'
import { runHref } from '../lib/route.ts'
import { ErrorNote } from './ui.tsx'

const POLL_MS = 1500

interface JobPanelProps {
  readonly initial: Job
  readonly onFinished: (job: Job) => void
}

export function JobPanel({ initial, onFinished }: JobPanelProps) {
  const [job, setJob] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (job.status !== 'running') return
    let active = true
    const timer = window.setTimeout(() => {
      api.getJob(job.id).then(
        (next) => {
          if (!active) return
          setJob(next)
          setError(null)
          setTick((n) => n + 1)
          if (next.status !== 'running') onFinished(next)
        },
        (reason: unknown) => {
          if (!active) return
          setError(errorMessage(reason))
          setTick((n) => n + 1)
        },
      )
    }, POLL_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [job.id, job.status, tick, onFinished])

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-sm">
        <StatusDot status={job.status} />
        <span className="font-mono text-zinc-300">{job.id}</span>
        {job.status === 'done' && (
          <a href={runHref(job.runId)} className="ml-auto font-medium text-peak hover:underline">
            Apri le clip →
          </a>
        )}
      </div>
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {error && <ErrorNote>Impossibile aggiornare lo stato: {error}</ErrorNote>}
      <pre
        role="log"
        className="max-h-56 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-400"
      >
        {job.logs.length > 0 ? job.logs.join('\n') : 'In attesa del primo aggiornamento…'}
      </pre>
    </div>
  )
}

function StatusDot({ status }: { readonly status: Job['status'] }) {
  const styles = {
    running: 'bg-amber-400 animate-pulse',
    done: 'bg-emerald-400',
    failed: 'bg-rose-500',
  } as const
  const labels = { running: 'In corso', done: 'Completato', failed: 'Fallito' } as const
  return (
    <span className="flex items-center gap-2">
      <span className={`size-2 rounded-full ${styles[status]}`} aria-hidden />
      <span className="font-medium">{labels[status]}</span>
    </span>
  )
}
