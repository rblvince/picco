import { useEffect, useState } from 'react'
import { api, errorMessage, type Job } from '../lib/api.ts'
import { runHref } from '../lib/route.ts'
import { Icon } from './icons.tsx'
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
        <span className="truncate font-mono text-xs text-ink-3">{job.id}</span>
        {job.status === 'done' && (
          <a
            href={runHref(job.runId)}
            className="ml-auto inline-flex h-9 shrink-0 items-center gap-2 rounded-[4px] bg-sign px-3 font-semibold text-sign-ink hover:bg-sign-hover"
          >
            Apri le clip
            <Icon name="arrowRight" />
          </a>
        )}
      </div>
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {error && <ErrorNote>Impossibile aggiornare lo stato: {error}</ErrorNote>}
      <pre
        role="log"
        className="max-h-56 overflow-auto rounded-[4px] bg-hall p-3 font-mono text-xs leading-relaxed text-ink-2"
      >
        {job.logs.length > 0 ? job.logs.join('\n') : 'In attesa del primo aggiornamento…'}
      </pre>
    </div>
  )
}

function StatusDot({ status }: { readonly status: Job['status'] }) {
  const styles = {
    running: 'bg-info motion-safe:animate-pulse',
    done: 'bg-go',
    failed: 'bg-stop',
  } as const
  const labels = { running: 'In corso', done: 'Completato', failed: 'Fallito' } as const
  return (
    <span className="flex items-center gap-2">
      <span className={`size-2 rounded-full ${styles[status]}`} aria-hidden />
      <span className="font-semibold text-ink">{labels[status]}</span>
    </span>
  )
}
