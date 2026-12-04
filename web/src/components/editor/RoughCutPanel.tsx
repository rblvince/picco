import { useEffect, useMemo, useRef, useState } from 'react'
import { durationAdvice } from '../../../../src/core/clips.ts'
import { applyRoughCut, proposeRoughCut, roughDuration, type RoughCut } from '../../../../src/core/edl/rough.ts'
import type { Span } from '../../../../src/core/edl/types.ts'
import { api, ApiError, errorMessage, type ClipProject, type ClipSpeech } from '../../lib/api.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { chosenCuts, cutKey, ROUGH_LABELS, toggleCut } from '../../lib/editor/rough.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { formatPrecise } from '../../lib/format.ts'
import { Button, ErrorNote } from '../ui.tsx'

type Props = {
  readonly runId: string
  readonly rank: number
  readonly project: ClipProject
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly disabled: boolean
  /** The chosen cuts, for the timeline to mark while the proposal is open; empty once it closes. */
  readonly onMarks: (spans: readonly Span[]) => void
}

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'open'; readonly speech: ClipSpeech; readonly skipped: ReadonlySet<string> }
  | { readonly kind: 'error'; readonly message: string }

const NO_MARKS: readonly Span[] = []
const NO_SPEECH = 'La trascrizione non è disponibile: installi whisper-cpp e il suo modello, poi riprovi.'

/**
 * «Sgrossa» (spec M3): asks the server for what is said in the clip, proposes a first cut from it and
 * shows each cut with a switch. The chosen ones go in as a single undoable edit.
 */
export function RoughCutPanel({ runId, rank, project, history, disabled, onMarks }: Props) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [message, setMessage] = useState<string | null>(null)
  const alive = useRef(true)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  /** Set when the proposal closes, so focus goes back to «Sgrossa» instead of the page. */
  const refocus = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const speech = state.kind === 'open' ? state.speech : null
  const skipped = state.kind === 'open' ? state.skipped : null
  const proposal = useMemo(() => (speech ? proposeRoughCut(project, speech) : null), [project, speech])
  const chosen = useMemo(() => (proposal && skipped ? chosenCuts(proposal.cuts, skipped) : []), [proposal, skipped])
  const marks = useMemo(() => (chosen.length > 0 ? chosen.map((cut) => cut.span) : NO_MARKS), [chosen])

  useEffect(() => {
    onMarks(marks)
  }, [marks, onMarks])
  useEffect(() => () => onMarks(NO_MARKS), [onMarks])
  useEffect(() => {
    if (state.kind === 'open') panel.current?.focus()
    if (state.kind === 'idle' && refocus.current) trigger.current?.focus()
    refocus.current = false
  }, [state.kind])

  const close = (): void => {
    refocus.current = true
    setState({ kind: 'idle' })
  }
  const toggle = (cut: RoughCut): void =>
    setState((current) => (current.kind === 'open' ? { ...current, skipped: toggleCut(current.skipped, cut) } : current))

  const open = async (): Promise<void> => {
    setState({ kind: 'loading' })
    setMessage(null)
    try {
      const heard = await api.getSpeech(runId, rank)
      if (alive.current) setState({ kind: 'open', speech: heard, skipped: new Set() })
    } catch (error: unknown) {
      const text = error instanceof ApiError && error.status === 503 ? NO_SPEECH : errorMessage(error)
      if (alive.current) setState({ kind: 'error', message: text })
    }
  }

  const apply = (): void => {
    if (disabled) return
    const result = tryEdit(project, (current) => applyRoughCut(current, chosen))
    if (!result.ok) return setMessage(result.message)
    if (result.project !== project) history.apply(() => result.project)
    setMessage(null)
    close()
  }

  if (state.kind !== 'open') {
    return (
      <div className="space-y-2">
        <Button ref={trigger} tone="neutral" size="sm" disabled={disabled || state.kind === 'loading'} onClick={() => void open()} title="Propone un primo taglio da quello che si dice nella clip">
          {state.kind === 'loading' ? 'Ascolto la clip…' : 'Sgrossa'}
        </Button>
        <p role="status" className="text-xs text-ink-3">
          {state.kind === 'loading' ? 'Ascolto la clip: la prima volta la trascrizione richiede qualche minuto.' : ''}
        </p>
        {state.kind === 'error' && <ErrorNote>{state.message}</ErrorNote>}
      </div>
    )
  }

  if (!proposal) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-ink-2">I pezzi della clip sono riordinati: «Sgrossa» lavora solo su un montaggio in ordine.</p>
        <Button tone="quiet" size="sm" onClick={close}>
          Chiudi
        </Button>
      </div>
    )
  }

  const duration = roughDuration(project, chosen)
  const advice = durationAdvice(duration)
  return (
    <section ref={panel} tabIndex={-1} aria-label="Primo taglio proposto" className="space-y-2 rounded-[4px] bg-hall-3 p-3 outline-none">
      <p aria-live="polite" className="text-xs text-ink-2">
        Con i tagli scelti la clip dura <span className="font-mono text-ink tabular-nums">{formatPrecise(duration)}</span>
      </p>
      {advice && <p className="text-xs text-ink-2">{advice}</p>}
      {proposal.cuts.length === 0 ? (
        <p className="text-xs text-ink-3">Niente da togliere: la clip è già asciutta.</p>
      ) : (
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {proposal.cuts.map((cut) => (
            <li key={cutKey(cut)}>
              <label className="flex items-center gap-2 text-xs text-ink-2">
                <input
                  type="checkbox"
                  checked={!state.skipped.has(cutKey(cut))}
                  onChange={() => toggle(cut)}
                  className="accent-sign"
                />
                <span className="w-20 shrink-0 text-ink">{ROUGH_LABELS[cut.reason]}</span>
                <span className="font-mono tabular-nums">
                  {formatPrecise(cut.span.start)} → {formatPrecise(cut.span.end)}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Button tone="sign" size="sm" disabled={disabled || chosen.length === 0} onClick={apply}>
          Applica {chosen.length} {chosen.length === 1 ? 'taglio' : 'tagli'}
        </Button>
        <Button tone="quiet" size="sm" onClick={close}>
          Scarta la proposta
        </Button>
      </div>
      {message && <ErrorNote>{message}</ErrorNote>}
    </section>
  )
}
