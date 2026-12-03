import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage, type LibraryEntry, type LibraryView, type QueuedClip, type Schedule } from '../lib/api.ts'
import { ENTRY_STATE_LABELS, slotLabel } from '../lib/library.ts'
import { startPoll } from '../lib/poll.ts'
import { clipHref } from '../lib/route.ts'
import { CalendarEditor } from './CalendarEditor.tsx'
import { Icon } from './icons.tsx'
import { Button, ErrorNote, Panel } from './ui.tsx'

/** Sends settle on the server within a minute or two: poll often enough to show them land. */
const POLL_MS = 10_000

const keyOf = (entry: LibraryEntry): string => `${entry.runId}/${entry.rank}`

const DATE = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const formatDate = (iso: string | null): string => (iso ? DATE.format(new Date(iso)) : '')

type Action = (entry: LibraryEntry) => Promise<unknown>

/** The library: the calendar, the queue of approved clips and the archive of clips sent to TikTok. */
export function LibraryPage() {
  const [view, setView] = useState<LibraryView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const locked = useRef(false)
  const generation = useRef(0)

  const refresh = useCallback(async () => {
    generation.current += 1
    const requestedAt = generation.current
    try {
      const fresh = await api.getLibrary()
      if (generation.current === requestedAt) setView(fresh)
      setLoadError(null)
    } catch (reason: unknown) {
      setLoadError(errorMessage(reason))
    }
  }, [])

  useEffect(() => {
    void refresh()
    return startPoll({
      fetch: api.getLibrary,
      onData: setView,
      onFailures: (count) => setLoadError(count > 1 ? 'Server non raggiungibile: riprovo…' : null),
      generation: () => generation.current,
      intervalMs: POLL_MS,
    })
  }, [refresh])

  /**
   * One action at a time, guarded by a ref so buttons stay enabled (and keep focus) meanwhile;
   * polls already in flight are discarded, and the page reloads afterwards, whatever the outcome.
   */
  const act = (action: Action) => async (entry: LibraryEntry) => {
    if (locked.current) return
    locked.current = true
    generation.current += 1
    setBusy(keyOf(entry))
    setActionError(null)
    try {
      await action(entry)
    } catch (reason: unknown) {
      setActionError(errorMessage(reason))
    } finally {
      locked.current = false
      setBusy(null)
      await refresh()
    }
  }

  if (!view) {
    return loadError ? <ErrorNote>{loadError}</ErrorNote> : <p className="text-ink-3">Caricamento della libreria…</p>
  }

  const onScheduleSaved = (schedule: Schedule) => {
    generation.current += 1
    setView((current) => (current ? { ...current, schedule } : current))
    void refresh()
  }

  const now = new Date()
  const moveTo = (position: number) => act((e) => api.moveInQueue(e.runId, e.rank, position))

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Libreria</h1>
        <p className="text-sm text-ink-3">
          Da postare per Jarvis:{' '}
          <span className="font-mono text-sign tabular-nums">{view.archive.filter((e) => e.state === 'due').length}</span>
          {' · '}Uscite nelle ultime 24 ore: <span className="font-mono text-ink tabular-nums">{view.sentLast24h}/{view.dailyLimit}</span>
        </p>
      </header>
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {actionError && <ErrorNote>{actionError}</ErrorNote>}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
        <Panel title="Calendario">
          <CalendarEditor saved={view.schedule} dailyLimit={view.dailyLimit} onSaved={onScheduleSaved} />
        </Panel>

        <div className="space-y-8">
          <Panel title={`In coda (${view.queue.length})`}>
            {view.queue.length === 0 ? (
              <p className="text-sm text-ink-3">Nessuna clip in coda. Le clip approvate entrano qui da sole.</p>
            ) : (
              <ol className="divide-y divide-line">
                {view.queue.map((entry, index) => (
                  <QueueRow
                    key={keyOf(entry)}
                    entry={entry}
                    label={entry.slot ? slotLabel(entry.slot, now, view.schedule.timezone) : null}
                    paused={view.schedule.paused}
                    busy={busy === keyOf(entry)}
                    onUp={index > 0 ? () => void moveTo(index - 1)(entry) : null}
                    onDown={index < view.queue.length - 1 ? () => void moveTo(index + 1)(entry) : null}
                    onSend={() => void act((e) => api.sendNow(e.runId, e.rank))(entry)}
                  />
                ))}
              </ol>
            )}
          </Panel>

          <Panel title="Archivio">
            {view.archive.length === 0 ? (
              <p className="text-sm text-ink-3">Ancora nessuna clip inviata a TikTok.</p>
            ) : (
              <ul className="divide-y divide-line">
                {view.archive.map((entry) => (
                  <ArchiveRow
                    key={keyOf(entry)}
                    entry={entry}
                    busy={busy === keyOf(entry)}
                    onRequeue={() => void act((e) => api.requeue(e.runId, e.rank))(entry)}
                    onPublished={() => void act((e) => api.markPublished(e.runId, e.rank))(entry)}
                  />
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

function ClipLink({ entry }: { readonly entry: LibraryEntry }) {
  return (
    <a href={clipHref(entry.runId, entry.rank)} className="font-medium text-ink hover:text-sign">
      Clip {entry.rank} <span className="font-mono text-xs text-ink-3">{entry.runId}</span>
    </a>
  )
}

interface QueueRowProps {
  readonly entry: QueuedClip
  readonly label: string | null
  readonly paused: boolean
  /** This row's action is running: its buttons say so instead of turning off. */
  readonly busy: boolean
  readonly onUp: (() => void) | null
  readonly onDown: (() => void) | null
  readonly onSend: () => void
}

function QueueRow({ entry, label, paused, busy, onUp, onDown, onSend }: QueueRowProps) {
  const when = !entry.ready
    ? 'Da completare: serve il render con i sottotitoli'
    : paused
      ? 'Calendario in pausa'
      : label
        ? `Uscirà ${label}`
        : 'Nessuna fascia libera nei prossimi giorni'

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <ClipLink entry={entry} />
        <p className={`text-sm ${entry.ready ? 'text-ink-2' : 'text-ink-3'}`}>{when}</p>
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" tone="quiet" aria-label={`Sposta su la clip ${entry.rank}`} disabled={!onUp} onClick={onUp ?? undefined}>
          ↑
        </Button>
        <Button size="sm" tone="quiet" aria-label={`Sposta giù la clip ${entry.rank}`} disabled={!onDown} onClick={onDown ?? undefined}>
          ↓
        </Button>
        <Button size="sm" disabled={!entry.ready} aria-busy={busy} onClick={onSend} title="Mettila subito in da-pubblicare, pronta per Jarvis">
          <Icon name="send" />
          {busy ? 'Attendi…' : 'Pronta ora'}
        </Button>
      </div>
    </li>
  )
}

interface ArchiveRowProps {
  readonly entry: LibraryEntry
  readonly busy: boolean
  readonly onRequeue: () => void
  readonly onPublished: () => void
}

const STATE_TONES: Record<LibraryEntry['state'], string> = {
  queued: 'bg-hall-3 text-ink-2',
  sending: 'bg-sign-dim text-sign',
  inbox: 'bg-sign-dim text-sign',
  due: 'bg-sign text-hall',
  published: 'bg-go-dim text-go',
  failed: 'bg-stop-dim text-stop',
}

function ArchiveRow({ entry, busy, onRequeue, onPublished }: ArchiveRowProps) {
  const date = entry.state === 'published' ? entry.publishedAt : entry.sentAt
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <ClipLink entry={entry} />
          <span className={`rounded-[3px] px-1.5 py-0.5 text-xs font-medium ${STATE_TONES[entry.state]}`}>{ENTRY_STATE_LABELS[entry.state]}</span>
          {date && <span className="text-xs text-ink-3">{formatDate(date)}</span>}
        </div>
        {entry.caption && <p className="truncate text-sm text-ink-2">{entry.caption}</p>}
        {entry.error && <p className="text-sm text-stop">{entry.error}</p>}
      </div>
      {entry.state === 'failed' && (
        <Button size="sm" aria-busy={busy} onClick={onRequeue}>
          {busy ? 'Attendi…' : 'Rimetti in coda'}
        </Button>
      )}
      {(entry.state === 'inbox' || entry.state === 'due') && (
        <Button size="sm" tone="go" aria-busy={busy} onClick={onPublished} title="Dopo averla pubblicata su TikTok">
          <Icon name="check" />
          {busy ? 'Attendi…' : 'Segna pubblicata'}
        </Button>
      )}
    </li>
  )
}
