import { useEffect, useRef, useState } from 'react'
import { api, errorMessage, mediaUrl, type PublishJob, type RunClip } from '../lib/api.ts'
import type { ChatActivity } from '../lib/editor/timeline.ts'
import { clipFlags, currentStep, shortcut, stepAvailable, toggleReason, type Step } from '../lib/workflow.ts'
import { REJECT_REASONS, type RejectReason } from '../../../src/core/reject-reasons.ts'
import { ReviewStep, StepNav } from './ClipSteps.tsx'
import { EditorShell } from './editor/EditorShell.tsx'
import { Icon } from './icons.tsx'
import { PublishBox } from './PublishBox.tsx'
import { Button, ErrorNote, Kbd } from './ui.tsx'

interface ClipWorkspaceProps {
  readonly runId: string
  readonly streamer: string | null
  readonly clip: RunClip
  readonly total: number
  readonly job: PublishJob | null
  readonly onChange: (clip: RunClip) => void
  readonly onJobChange: (job: PublishJob) => void
  /** Null at either end of the run. */
  readonly onPrev: (() => void) | null
  readonly onNext: (() => void) | null
  /** The run's chat, for the timeline's peak marker and snapping. */
  readonly chat: Omit<ChatActivity, 'peakAt'>
}

/** Typing targets and media players keep their own keys; shortcuts never fire there or with a modifier held. */
const OWN_KEYS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'])

function ignoredKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return true
  const target = event.target
  return target instanceof HTMLElement && (target.isContentEditable || OWN_KEYS.has(target.tagName))
}

/** One clip in focus: the video on stage, the current step and its next action beside it. */
export function ClipWorkspace({ runId, streamer, clip, total, job, onChange, onJobChange, onPrev, onNext, chat }: ClipWorkspaceProps) {
  const [step, setStep] = useState<Step>(() => currentStep(clip))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  /** Set synchronously, so two quick key presses cannot both pass before `busy` re-renders. */
  const inFlight = useRef(false)

  /** Runs one save at a time and surfaces its error. */
  const save = async (request: () => Promise<RunClip>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      onChange(await request())
    } catch (failure: unknown) {
      setError(errorMessage(failure))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const rendering = clip.rendering === true
  const locked = busy || rendering
  /** A step that stopped being available (e.g. the clip was just rejected) falls back to review. */
  const view: Step = stepAvailable(step, clip) ? step : 'review'
  const flags = clipFlags(clip, job)
  const editing = view === 'trim' && clip.sourceFile !== null

  /** Review decisions stay possible while a render runs, as before the redesign. */
  const setStatus = async (status: 'approved' | 'rejected', toggle: boolean) => {
    const next = clip.status === status ? (toggle ? 'pending' : null) : status
    if (next !== null) await save(() => api.setStatus(runId, clip.rank, next))
  }

  /** Reasons only label a rejection; picking one again drops it. */
  const setReason = async (reason: RejectReason) => {
    if (clip.status !== 'rejected') return
    await save(() => api.setReasons(runId, clip.rank, toggleReason(clip.reasons, reason)))
  }

  /** Switching clips remounts this workspace; keep keyboard focus inside it instead of dropping to the page. */
  useEffect(() => {
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [])

  const goToStep = (next: Step) => {
    setError(null)
    setStep(next)
  }

  // Latest handlers for the window listener, which subscribes once per clip.
  const rejected = clip.status === 'rejected'
  const keys = useRef({ onPrev, onNext, setStatus, setReason, rejected })
  keys.current = { onPrev, onNext, setStatus, setReason, rejected }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ignoredKey(event)) return
      const action = shortcut(event.key)
      if (!action) return
      const k = keys.current
      // Digits only mean something on a rejected clip; elsewhere they stay with the browser.
      if (action.kind === 'reason' && !k.rejected) return
      if ((action.kind === 'next' || action.kind === 'prev') && event.repeat) return
      if (action.kind === 'next') k.onNext?.()
      else if (action.kind === 'prev') k.onPrev?.()
      else if (action.kind === 'approve') void k.setStatus('approved', false)
      else if (action.kind === 'reason') void k.setReason(action.reason)
      else void k.setStatus('rejected', false)
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [clip.rank])

  const vertical = clip.layout !== null
  const header = (
    <div className="flex items-center justify-between gap-3">
      <p className="flex items-baseline gap-3">
        <span key={clip.rank} className="flap inline-block bg-sign px-2 font-mono text-4xl leading-tight font-semibold text-sign-ink tabular-nums">
          {String(clip.rank).padStart(2, '0')}
        </span>
        <span className="font-mono text-sm text-ink-3 tabular-nums">di {String(total).padStart(2, '0')}</span>
      </p>
      <div className="flex items-center gap-1">
        <Button tone="quiet" size="sm" disabled={!onPrev} onClick={() => onPrev?.()} aria-label="Clip precedente">
          <Icon name="arrowUp" />
          <Kbd>K</Kbd>
        </Button>
        <Button tone="quiet" size="sm" disabled={!onNext} onClick={() => onNext?.()} aria-label="Clip successiva">
          <Icon name="arrowDown" />
          <Kbd>J</Kbd>
        </Button>
      </div>
    </div>
  )
  const nav = <StepNav clip={clip} flags={flags} step={view} onStep={goToStep} />

  if (editing) {
    return (
      <div ref={root} tabIndex={-1} className="outline-none">
        <EditorShell runId={runId} clip={clip} chat={{ ...chat, peakAt: clip.peakAt }} header={header} nav={nav} onChange={onChange} onPrev={onPrev} onNext={onNext} />
      </div>
    )
  }

  return (
    <div ref={root} tabIndex={-1} className="grid gap-6 outline-none xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
      <section aria-label="Anteprima" className="min-w-0 space-y-3">
        {header}

        {clip.file ? (
          <div className="grid place-items-center rounded-[6px] bg-black">
            <video
              key={clip.version}
              src={mediaUrl(runId, clip.file, clip.version)}
              controls
              preload="metadata"
              className={vertical ? 'aspect-[9/16] max-h-[min(72vh,780px)] w-auto' : 'aspect-video w-full'}
            />
          </div>
        ) : (
          <div className="grid aspect-video place-items-center rounded-[6px] bg-hall-2 text-sm text-ink-3">Clip non tagliata (solo analisi).</div>
        )}

      </section>

      <section aria-label="Passi della clip" className="space-y-5 xl:sticky xl:top-[7.5rem] xl:self-start">
        {nav}
        <div className="rounded-[6px] bg-hall-2 p-5">
          {view === 'review' && (
            <ReviewStep
              clip={clip}
              busy={locked}
              rendering={rendering}
              onStatus={(status) => void setStatus(status, true)}
              onReason={(reason) => void setReason(reason)}
              onNext={() => goToStep(currentStep(clip) === 'review' ? 'trim' : currentStep(clip))}
            />
          )}
          {view === 'trim' && <p className="text-sm text-ink-2">Questa clip non ha la sorgente orizzontale da montare: la rigeneri dall’analisi.</p>}
          {view === 'publish' && (
            <div className="space-y-5">
              <PublishBox key={clip.version} runId={runId} streamer={streamer} clip={clip} onChange={onChange} job={job} />
              <Button tone={flags.sent ? 'sign' : 'neutral'} size="md" className="w-full justify-between" disabled={!onNext} onClick={() => onNext?.()}>
                Clip successiva
                <Icon name="arrowRight" />
              </Button>
            </div>
          )}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <p className="hidden items-center gap-2 text-xs text-ink-3 lg:flex">
          <Icon name="keyboard" className="size-3.5" />
          <Kbd>J</Kbd>/<Kbd>K</Kbd> clip · <Kbd>A</Kbd> approva · <Kbd>X</Kbd> scarta · <Kbd>1</Kbd>–<Kbd>{REJECT_REASONS.length}</Kbd> motivo
        </p>
      </section>
    </div>
  )
}
