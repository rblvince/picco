import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { transcriptLines, wordEdges, type TranscriptLine, type TranscriptWord } from '../../../../src/core/edl/transcript.ts'
import type { Span } from '../../../../src/core/edl/types.ts'
import { errorMessage, type ClipProject, type ClipSpeech } from '../../lib/api.ts'
import { tryEdit } from '../../lib/editor/inspector.ts'
import { speechOrNull } from '../../lib/editor/speech.ts'
import { cutSelection, extendSelection, moveSentence, nudgeSentence, selectedIndexes, type WordRange } from '../../lib/editor/transcript.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { Button, ErrorNote, Kbd } from '../ui.tsx'

type Props = {
  readonly runId: string
  readonly rank: number
  readonly project: ClipProject
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly transport: Pick<Transport, 'seek'>
  readonly disabled: boolean
  /** The word edges, for Q/W to catch; empty while the transcript is closed. */
  readonly onEdges: (edges: readonly number[]) => void
}

/** The sentence being dragged and the piece it comes from (a cold open may show the same moment). */
type Dragged = { readonly span: Span; readonly from: number }

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'open'; readonly speech: ClipSpeech }
  | { readonly kind: 'error'; readonly message: string }

const NO_EDGES: readonly number[] = []
const NO_SPEECH = 'La trascrizione non è disponibile: installi whisper-cpp e il suo modello, poi riprovi.'
const CUT_KEYS = new Set(['Backspace', 'Delete'])
const STEP_KEYS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 }
const LABEL_WORDS = 4

/** The first words of a sentence, so its ↑/↓ say which one they move. */
const sentenceLabel = (words: readonly TranscriptWord[]): string => words.slice(0, LABEL_WORDS).map((word) => word.text).join(' ')

/**
 * Editing from the transcript (spec M7): click a word to play from there, shift-click to stretch the
 * selection, Canc to cut it; drag a sentence onto another piece (or use ↑/↓) to reorder. Each edit is one undo step.
 */
export function TranscriptPanel({ runId, rank, project, history, transport, disabled, onEdges }: Props) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [range, setRange] = useState<WordRange | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [dragged, setDragged] = useState<Dragged | null>(null)
  const [dropTo, setDropTo] = useState<number | null>(null)
  const [done, setDone] = useState('')
  const alive = useRef(true)
  /** Focus lands here after an edit: the edited word or sentence is gone, and the page would take ⌫ as «delete the segment». */
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    setMessage(null)
    setRange(null)
  }, [project])

  const speech = state.kind === 'open' ? state.speech : null
  const lines = useMemo(() => (speech ? transcriptLines(project, speech.map) : []), [project, speech])
  const edges = useMemo(() => (speech ? wordEdges(speech.map.words) : NO_EDGES), [speech])
  useEffect(() => onEdges(edges), [edges, onEdges])
  useEffect(() => () => onEdges(NO_EDGES), [onEdges])
  const picked = useMemo(() => new Set(selectedIndexes(range)), [range])

  const open = async (): Promise<void> => {
    setState({ kind: 'loading' })
    try {
      const heard = await speechOrNull(runId, rank)
      if (alive.current) setState(heard ? { kind: 'open', speech: heard } : { kind: 'error', message: NO_SPEECH })
    } catch (error: unknown) {
      if (alive.current) setState({ kind: 'error', message: errorMessage(error) })
    }
  }

  const apply = (update: (current: ClipProject) => ClipProject, note: string): void => {
    if (disabled) return
    const result = tryEdit(project, update)
    if (!result.ok) return setMessage(result.message)
    setMessage(null)
    if (result.project === project) return
    history.apply(() => result.project)
    setDone(note)
    panel.current?.focus()
  }

  const cut = (): void => {
    if (speech) apply((current) => cutSelection(current, speech.map.words, range), `Tagliate ${picked.size} parole.`)
  }
  /** Arrows walk the words (one tab stop for the whole text), ⇧ stretches the selection; ⌫/Canc cut it. */
  const onKeyDown = (event: KeyboardEvent): void => {
    if (disabled || event.metaKey || event.ctrlKey || event.altKey) return
    if (CUT_KEYS.has(event.key)) {
      event.preventDefault()
      if (!event.repeat) cut()
      return
    }
    const step = STEP_KEYS[event.key]
    const at = event.target instanceof HTMLElement ? Number(event.target.dataset.word ?? Number.NaN) : Number.NaN
    if (step === undefined || Number.isNaN(at)) return
    const next = panel.current?.querySelector<HTMLButtonElement>(`[data-word="${at + step}"]`)
    if (!next) return
    event.preventDefault()
    next.focus()
    if (event.shiftKey) setRange((current) => extendSelection(current ?? { anchor: at, focus: at }, at + step, true))
  }
  const pick = (line: TranscriptLine, word: TranscriptWord, event: MouseEvent): void => {
    setRange((current) => extendSelection(current, word.index, event.shiftKey))
    if (!event.shiftKey) transport.seek(word.start, line.segment)
  }
  const drop = (event: DragEvent, to: number): void => {
    event.preventDefault()
    if (dragged) apply((current) => moveSentence(current, dragged.span, to, dragged.from), 'Frase spostata.')
    setDragged(null)
    setDropTo(null)
  }
  const over = (event: DragEvent, to: number): void => {
    if (!dragged) return
    event.preventDefault()
    setDropTo(to)
  }
  const tabStop = range?.focus ?? lines[0]?.sentences[0]?.words[0]?.index ?? -1
  const zone = (to: number): string => (dropTo === to ? 'ring-1 ring-ink-2' : '')

  if (state.kind !== 'open') {
    return (
      <div className="space-y-2">
        <Button tone="neutral" size="sm" disabled={state.kind === 'loading'} onClick={() => void open()} title="Monta dal testo: cancelli parole, sposti frasi">
          {state.kind === 'loading' ? 'Ascolto la clip…' : 'Testo'}
        </Button>
        {state.kind === 'error' && <ErrorNote>{state.message}</ErrorNote>}
      </div>
    )
  }

  return (
    <section ref={panel} tabIndex={-1} aria-label="Montaggio dal testo" data-cuts data-arrows className="space-y-2 rounded-[4px] bg-hall-3 p-3 outline-none" onKeyDown={onKeyDown}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">
          Clic: ascolta · ⇧clic o ⇧←/→: estendi · <Kbd>⌫</Kbd> taglia · <Kbd>Q</Kbd>/<Kbd>W</Kbd> rifila sulle parole
        </p>
        <Button tone="quiet" size="sm" disabled={disabled || picked.size === 0} onClick={cut}>
          Taglia
        </Button>
      </div>
      <ol className="max-h-72 space-y-2 overflow-y-auto">
        {lines.map((line) => (
          <li key={`${line.id}-${line.segment}`} onDragOver={(event) => over(event, line.segment)} onDragLeave={() => setDropTo(null)} onDrop={(event) => drop(event, line.segment)} className={`rounded-[4px] bg-hall-2 p-2 ${zone(line.segment)}`}>
            <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">Pezzo {line.segment + 1}</p>
            {line.sentences.length === 0 && <p className="text-xs text-ink-3">Nessuna parola.</p>}
            {line.sentences.map((sentence, i) => (
              <div
                key={`${sentence.span.start}`}
                draggable={!disabled}
                onDragStart={(event) => {
                  // Firefox starts no drag without data.
                  event.dataTransfer.setData('text/plain', sentenceLabel(sentence.words))
                  event.dataTransfer.effectAllowed = 'move'
                  setDragged({ span: sentence.span, from: line.segment })
                }}
                onDragEnd={() => {
                  setDragged(null)
                  setDropTo(null)
                }}
                className="group flex items-start gap-1"
              >
                <p className="min-w-0 flex-1 text-sm leading-6 text-ink-2">
                  {sentence.words.map((word) => (
                    <button
                      key={word.index}
                      type="button"
                      data-word={word.index}
                      tabIndex={word.index === tabStop ? 0 : -1}
                      aria-pressed={picked.has(word.index)}
                      onClick={(event) => pick(line, word, event)}
                      className={`rounded-[2px] px-0.5 ${picked.has(word.index) ? 'bg-stop-dim text-stop line-through' : word.kind === 'word' ? 'hover:bg-hall-3' : 'text-ink-3 hover:bg-hall-3'}`}
                    >
                      {word.text}
                    </button>
                  ))}
                </p>
                <span className="flex shrink-0 gap-0.5">
                  <Button tone="quiet" size="sm" disabled={disabled} aria-label={`Sposta prima «${sentenceLabel(sentence.words)}»`} onClick={() => apply((current) => nudgeSentence(current, line, i, -1), 'Frase spostata prima.')}>
                    ↑
                  </Button>
                  <Button tone="quiet" size="sm" disabled={disabled} aria-label={`Sposta dopo «${sentenceLabel(sentence.words)}»`} onClick={() => apply((current) => nudgeSentence(current, line, i, 1), 'Frase spostata dopo.')}>
                    ↓
                  </Button>
                </span>
              </div>
            ))}
          </li>
        ))}
        <li aria-hidden onDragOver={(event) => over(event, project.segments.length)} onDragLeave={() => setDropTo(null)} onDrop={(event) => drop(event, project.segments.length)} className={`rounded-[4px] border border-dashed border-hall-3 p-2 text-center text-xs text-ink-3 ${zone(project.segments.length)}`}>
          Trascini qui una frase per metterla in fondo
        </li>
      </ol>
      <p role="status" className="sr-only">{done}</p>
      {message && <ErrorNote>{message}</ErrorNote>}
    </section>
  )
}
