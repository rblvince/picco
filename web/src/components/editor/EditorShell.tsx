import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { bladeSegments } from '../../../../src/core/edl/ops.ts'
import type { Span } from '../../../../src/core/edl/types.ts'
import { outputDuration } from '../../../../src/core/edl/evaluate.ts'
import { api, errorMessage, type ClipProject, type RunClip } from '../../lib/api.ts'
import { MIN_CLIP_SECONDS } from '../../lib/labels.ts'
import { formatPrecise } from '../../lib/format.ts'
import type { SaveStatus } from '../../lib/editor/autosave.ts'
import type { ChatActivity } from '../../lib/editor/timeline.ts'
import { createTransport, type Transport } from '../../lib/editor/transport.ts'
import { useEditorKeys } from '../../lib/editor/useEditorKeys.ts'
import { lastSaveOf, useProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { useProxy } from '../../lib/editor/useProxy.ts'
import { Icon } from '../icons.tsx'
import { Button, ErrorNote, Kbd } from '../ui.tsx'
import { Inspector } from './Inspector.tsx'
import { PresetBar } from './PresetBar.tsx'
import { ColdOpenToggle } from './ColdOpenToggle.tsx'
import { RhythmPanel } from './RhythmPanel.tsx'
import { LoopToggle } from './LoopToggle.tsx'
import { SoundPanel } from './SoundPanel.tsx'
import { TranscriptPanel } from './TranscriptPanel.tsx'
import { RoughCutPanel } from './RoughCutPanel.tsx'
import { ProgramViewer } from './ProgramViewer.tsx'
import { SourceViewer } from './SourceViewer.tsx'
import { Timeline } from './Timeline.tsx'

type Props = {
  readonly runId: string
  readonly clip: RunClip
  readonly chat: ChatActivity
  /** The clip number with its prev/next buttons, above the stage. */
  readonly header: ReactNode
  /** The step tabs, above the side panel. */
  readonly nav: ReactNode
  readonly onChange: (clip: RunClip) => void
  readonly onPrev: (() => void) | null
  readonly onNext: (() => void) | null
}

type Load = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly rank: number; readonly project: ClipProject } | { readonly kind: 'error'; readonly message: string }

const STATUS_LABELS: Readonly<Record<SaveStatus, string>> = {
  saved: 'Salvato',
  pending: 'Modifiche in attesa…',
  saving: 'Salvataggio…',
  conflict: 'Modificato in un’altra scheda',
  error: 'Salvataggio non riuscito, riprovo…',
}

const GRID = 'grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]'

/** The «Monta» step (spec §7): loads the clip's project, then the editor; a reload after a conflict reloads it. */
export function EditorShell(props: Props) {
  const { runId, clip } = props
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setLoad({ kind: 'loading' })
    const rank = clip.rank
    // A clip just left may still be saving: read it back only after that save, or its revision is stale.
    lastSaveOf(runId, rank)
      .then(() => api.getProject(runId, rank))
      .then(
        (project) => live && setLoad({ kind: 'ready', rank, project }),
        (reason: unknown) => live && setLoad({ kind: 'error', message: errorMessage(reason) }),
      )
    return () => {
      live = false
    }
  }, [runId, clip.rank, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  if (load.kind === 'ready' && load.rank === clip.rank)
    return <Editor key={`${clip.rank}-${attempt}`} {...props} opened={load.project} onReload={reload} />
  return (
    <div className={GRID}>
      <section aria-label="Montaggio" className="min-w-0 space-y-3">
        {props.header}
        <div className="grid aspect-video place-items-center rounded-[6px] bg-hall-2 text-sm text-ink-3">
          {load.kind === 'error' ? <ErrorNote>{load.message}</ErrorNote> : 'Apro il progetto…'}
        </div>
      </section>
      <section aria-label="Passi della clip" className="space-y-5">
        {props.nav}
        {load.kind === 'error' && (
          <Button tone="neutral" size="md" onClick={reload}>
            <Icon name="reset" />
            Riprova
          </Button>
        )}
      </section>
    </div>
  )
}

type EditorProps = Props & { readonly opened: ClipProject; readonly onReload: () => void }

function Editor({ runId, clip, chat, header, nav, onChange, onPrev, onNext, opened, onReload }: EditorProps) {
  const history = useProjectHistory(runId, clip.rank, opened)
  const proxy = useProxy(runId, clip.rank)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Span | null>(null)
  const [layerId, setLayerId] = useState<string | null>(null)
  const [proposed, setProposed] = useState<readonly Span[]>([])
  const [wordEdges, setWordEdges] = useState<readonly number[]>([])
  const latest = useRef(history.project)
  useLayoutEffect(() => {
    latest.current = history.project
  })
  const [transport] = useState<Transport>(() => createTransport(() => latest.current, { onError: setError }))
  useEffect(() => () => transport.stop(), [transport])

  const { project, status } = history
  const locked = busy || clip.rendering === true || status === 'conflict'
  /** A picked segment that a later edit removed or reshaped is no longer selected. */
  const selected = picked && bladeSegments(project).some((s) => s.start === picked.start && s.end === picked.end) ? picked : null
  const length = outputDuration(project)
  const tooShort = length < MIN_CLIP_SECONDS

  useEditorKeys({ history, transport, selected, onRipple: () => setPicked(null), wordEdges, locked, onPrev, onNext })

  const render = async (): Promise<void> => {
    if (locked || tooShort) return
    setBusy(true)
    setError(null)
    try {
      onChange(await api.renderProject(runId, clip.rank, project))
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={GRID}>
      <section aria-label="Montaggio" className="min-w-0 space-y-3">
        {header}
        {proxy.kind === 'ready' ? (
          <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <SourceViewer
              project={project}
              src={proxy.url}
              transport={transport}
              history={history}
              selected={layerId}
              onSelect={setLayerId}
              disabled={locked}
            />
            <ProgramViewer project={project} src={proxy.url} transport={transport} />
          </div>
        ) : (
          <div className="grid aspect-video place-items-center rounded-[6px] bg-hall-2 p-6 text-center text-sm text-ink-3">
            {proxy.kind === 'preparing' ? 'Preparo l’anteprima della sorgente (qualche secondo la prima volta)…' : <ErrorNote>{proxy.message}</ErrorNote>}
          </div>
        )}
        <Timeline project={project} chat={chat} transport={transport} history={history} selected={selected} onSelect={setPicked} disabled={locked} proposed={proposed} />
      </section>

      <section aria-label="Passi della clip" className="space-y-5 xl:sticky xl:top-[7.5rem] xl:self-start">
        {nav}
        <div className="space-y-4 rounded-[6px] bg-hall-2 p-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-mono text-3xl font-semibold text-ink tabular-nums">{formatPrecise(length)}</p>
            <p role="status" className={`text-xs ${status === 'saved' ? 'text-ink-3' : 'text-ink-2'}`}>
              {STATUS_LABELS[status]}
            </p>
          </div>
          {tooShort && <ErrorNote>La clip dura meno di {MIN_CLIP_SECONDS} secondi: allarghi l’intervallo.</ErrorNote>}
          {status === 'conflict' && (
            <div className="space-y-2">
              <ErrorNote>Questo progetto è stato salvato da un’altra scheda. Ricarichi per continuare da lì.</ErrorNote>
              <Button tone="neutral" size="sm" onClick={onReload}>
                <Icon name="reset" />
                Ricarica il progetto
              </Button>
            </div>
          )}
          <PresetBar project={project} history={history} layout={clip.layout} chat={chat} disabled={locked} />
          <RoughCutPanel key={clip.rank} runId={runId} rank={clip.rank} project={project} history={history} disabled={locked} onMarks={setProposed} />
          <TranscriptPanel key={`text-${clip.rank}`} runId={runId} rank={clip.rank} project={project} history={history} transport={transport} disabled={locked} onEdges={setWordEdges} />
          <ColdOpenToggle key={`open-${clip.rank}`} runId={runId} rank={clip.rank} peakAt={clip.peakAt} project={project} history={history} disabled={locked} />
          <RhythmPanel key={`rhythm-${clip.rank}`} peakAt={clip.peakAt} layout={clip.layout} project={project} transport={transport} history={history} disabled={locked} />
          <LoopToggle key={`loop-${clip.rank}`} runId={runId} rank={clip.rank} project={project} history={history} disabled={locked} />
          <SoundPanel key={`sound-${clip.rank}`} project={project} history={history} disabled={locked} />
          <Inspector project={project} transport={transport} history={history} selected={layerId} onSelect={setLayerId} disabled={locked} />
          <div className="flex gap-2">
            <Button tone="quiet" size="sm" disabled={!history.canUndo || locked} onClick={history.undo} aria-label="Annulla">
              <Icon name="reset" />
              <Kbd>⌘Z</Kbd>
            </Button>
            <Button tone="quiet" size="sm" disabled={!history.canRedo || locked} onClick={history.redo} aria-label="Ripeti">
              <Icon name="redo" />
              <Kbd>⇧⌘Z</Kbd>
            </Button>
          </div>
          <Button tone="sign" size="lg" className="w-full justify-between" disabled={locked || tooShort} onClick={() => void render()}>
            {clip.rendering ? 'Rendering in corso…' : 'Salva e renderizza'}
            <Icon name="save" />
          </Button>
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
        <p className="hidden flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3 lg:flex">
          <Icon name="keyboard" className="size-3.5" />
          <Kbd>Spazio</Kbd> play · <Kbd>J</Kbd>
          <Kbd>K</Kbd>
          <Kbd>L</Kbd> shuttle · <Kbd>I</Kbd>/<Kbd>O</Kbd> in/out · <Kbd>B</Kbd> lama · <Kbd>Canc</Kbd> togli pezzo · <Kbd>⌥J</Kbd>/<Kbd>⌥K</Kbd> clip
        </p>
      </section>
    </div>
  )
}
