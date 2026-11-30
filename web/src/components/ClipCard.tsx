import { useState } from 'react'
import { api, errorMessage, mediaUrl, type ClipStatus, type RunClip } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { LAYOUT_LABELS, STATUS_LABELS } from '../lib/labels.ts'
import { ClipEditor } from './ClipEditor.tsx'
import { PublishBox } from './PublishBox.tsx'
import { Button, ErrorNote } from './ui.tsx'

interface ClipCardProps {
  readonly runId: string
  readonly clip: RunClip
  readonly onChange: (clip: RunClip) => void
}

export function ClipCard({ runId, clip, onChange }: ClipCardProps) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** One request at a time per clip, so a late response never overwrites a newer one. */
  const [busy, setBusy] = useState(false)
  const vertical = clip.layout !== null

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
        <p className="rounded-md bg-zinc-950 p-6 text-center text-sm text-zinc-500">Clip non tagliata (solo analisi).</p>
      )}

      <p className="text-xs text-zinc-500">
        {clip.layout ? LAYOUT_LABELS[clip.layout.kind] : LAYOUT_LABELS.none} · punteggio {clip.score.toFixed(1)}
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
          <Button className="ml-auto" onClick={() => setEditing(true)}>
            Modifica
          </Button>
        )}
      </div>

      {editing && (
        <ClipEditor
          runId={runId}
          clip={clip}
          busy={busy}
          onBusyChange={setBusy}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            onChange(saved)
            setEditing(false)
          }}
        />
      )}

      {clip.file && clip.status === 'approved' && !editing && (
        <PublishBox key={clip.version} runId={runId} rank={clip.rank} />
      )}
    </article>
  )
}
