import { useId, useState } from 'react'
import { api, errorMessage, mediaUrl, type ClipStatus, type PublishJob, type RunClip } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { LAYOUT_LABELS, STATUS_LABELS } from '../lib/labels.ts'
import { ClipEditor } from './ClipEditor.tsx'
import { PublishBox } from './PublishBox.tsx'
import { Button, ErrorNote } from './ui.tsx'

interface ClipCardProps {
  readonly runId: string
  readonly streamer: string | null
  readonly clip: RunClip
  readonly onChange: (clip: RunClip) => void
}

export function ClipCard({ runId, streamer, clip, onChange }: ClipCardProps) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** One request at a time per clip, so a late response never overwrites a newer one. */
  const [busy, setBusy] = useState(false)
  /** Kept here, not in PublishBox, so a send in progress is not forgotten when the box unmounts. */
  const [publishJob, setPublishJob] = useState<PublishJob | null>(null)
  const vertical = clip.layout !== null
  /** The server is the source of truth: it knows about renders started in another tab or before a reload. */
  const renderingOnServer = Boolean(clip.rendering)
  const statusId = useId()

  const setStatus = async (status: ClipStatus) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      onChange(await api.setStatus(runId, clip.rank, clip.status === status ? 'pending' : status))
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          <span className="text-peak">#{clip.rank}</span> · {formatClock(clip.start)} – {formatClock(clip.end)}
        </h3>
        <span className="text-xs text-zinc-400">{STATUS_LABELS[clip.status]}</span>
      </header>

      {clip.file ? (
        <video
          key={clip.version}
          src={mediaUrl(runId, clip.file, clip.version)}
          controls
          preload="metadata"
          className={`w-full rounded-md bg-black ${vertical ? 'mx-auto aspect-9/16 max-h-[28rem] w-auto' : 'aspect-video'}`}
        />
      ) : (
        <p className="rounded-md bg-zinc-950 p-6 text-center text-sm text-zinc-400">Clip non tagliata (solo analisi).</p>
      )}

      <p className="text-xs text-zinc-400">
        {clip.layout ? LAYOUT_LABELS[clip.layout.kind] : LAYOUT_LABELS.none} · punteggio {clip.score.toFixed(1)}
      </p>

      {/* Always mounted: screen readers announce live regions reliably only when their content changes. */}
      <p id={statusId} role="status" className="flex items-center gap-2 text-sm text-amber-200 empty:hidden">
        {renderingOnServer && (
          <>
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-amber-400" />
            Render in corso: la clip si aggiorna da sola quando ha finito.
          </>
        )}
      </p>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-wrap gap-2">
        <Button tone="good" aria-pressed={clip.status === 'approved'} disabled={busy} onClick={() => setStatus('approved')}>
          Approva
        </Button>
        <Button tone="bad" aria-pressed={clip.status === 'rejected'} disabled={busy} onClick={() => setStatus('rejected')}>
          Scarta
        </Button>
        {clip.file && !editing && (
          <Button
            className="ml-auto"
            disabled={renderingOnServer}
            aria-describedby={renderingOnServer ? statusId : undefined}
            onClick={() => setEditing(true)}>
            Modifica
          </Button>
        )}
      </div>

      {editing && (
        <ClipEditor
          // A render finished elsewhere changes the version: start over from the new clip instead of saving stale values.
          key={clip.version}
          runId={runId}
          clip={clip}
          busy={busy || renderingOnServer}
          onBusyChange={setBusy}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            onChange(saved)
            setEditing(false)
          }}
        />
      )}

      {clip.file && clip.status === 'approved' && !editing && (
        <PublishBox
          key={clip.version}
          runId={runId}
          streamer={streamer}
          clip={clip}
          onChange={onChange}
          job={publishJob}
          onJobChange={setPublishJob}
        />
      )}
    </article>
  )
}
