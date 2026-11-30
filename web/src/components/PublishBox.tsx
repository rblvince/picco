import { useEffect, useState } from 'react'
import { api, errorMessage, type PublishJob } from '../lib/api.ts'
import { PUBLISH_LABELS, isPublishActive } from '../lib/publish.ts'
import { Button, ErrorNote } from './ui.tsx'

const POLL_MS = 2000
const COPIED_MS = 2000

interface PublishBoxProps {
  readonly runId: string
  readonly rank: number
}

/** Sends an approved clip to the TikTok inbox as a draft and shows the caption to paste. */
export function PublishBox({ runId, rank }: PublishBoxProps) {
  const [job, setJob] = useState<PublishJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [tick, setTick] = useState(0)

  const active = job !== null && isPublishActive(job.state)

  useEffect(() => {
    if (!job || !isPublishActive(job.state)) return
    let live = true
    const timer = window.setTimeout(() => {
      api.getPublish(job.id).then(
        (next) => {
          if (!live) return
          setJob(next)
          setError(null)
          setTick((n) => n + 1)
        },
        (reason: unknown) => {
          if (!live) return
          setError(`Impossibile aggiornare lo stato: ${errorMessage(reason)}`)
          setTick((n) => n + 1)
        },
      )
    }, POLL_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [job, tick])

  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      setJob(await api.publish(runId, rank))
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!job) return
    try {
      await navigator.clipboard.writeText(job.caption)
      setCopied(true)
      window.setTimeout(() => setCopied(false), COPIED_MS)
    } catch (reason: unknown) {
      setError(`Copia non riuscita: ${errorMessage(reason)}`)
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-sm">
      <div className="flex items-center gap-2">
        <Button tone="primary" disabled={busy || active} onClick={send}>
          {job?.state === 'inbox' ? 'Invia di nuovo' : 'Invia come bozza a TikTok'}
        </Button>
        {job && (
          <span aria-live="polite" className={job.state === 'failed' ? 'text-rose-300' : 'text-zinc-400'}>
            {PUBLISH_LABELS[job.state]}
          </span>
        )}
      </div>
      {job?.error && <ErrorNote>{job.error}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}
      {job && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500">Didascalia da incollare su TikTok</span>
            <Button className="text-xs" onClick={copy}>
              {copied ? 'Copiata ✓' : 'Copia'}
            </Button>
          </div>
          <textarea
            readOnly
            value={job.caption}
            rows={4}
            className="w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs text-zinc-300"
          />
        </div>
      )}
    </div>
  )
}
