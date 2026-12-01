import { useEffect, useRef, useState } from 'react'
import { cutTouches, keptSpans, spansDuration, type Span } from '../../../src/core/cuts.ts'
import { api, errorMessage, mediaUrl, type LayoutInput, type PublishJob, type RunClip } from '../lib/api.ts'
import { MIN_CLIP_SECONDS, layoutInput, usesCam, type LayoutKind } from '../lib/labels.ts'
import { DEFAULT_FACECAM, type Region } from '../lib/region.ts'
import { clipFlags, currentStep, nudgeRange, shortcut, stepAvailable, type Step, type TrimLimits, type TrimRange } from '../lib/workflow.ts'
import { ReviewStep, StepNav, TrimStep } from './ClipSteps.tsx'
import { FacecamEditor } from './FacecamEditor.tsx'
import { Icon } from './icons.tsx'
import { PublishBox } from './PublishBox.tsx'
import { TrimStrip } from './TrimStrip.tsx'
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
  /** Unsaved edits left on this clip earlier; kept by the page so switching clips loses nothing. */
  readonly savedDraft: Draft | null
  readonly onDraftChange: (rank: number, draft: Draft | null) => void
}

export interface Draft {
  readonly kind: LayoutKind
  readonly cam: Region
  readonly range: TrimRange
  readonly subtitles: boolean
  /** Parts removed from the range, in VOD seconds. */
  readonly cuts: readonly Span[]
}

const draftOf = (clip: RunClip): Draft => ({
  kind: clip.layout?.kind ?? 'none',
  cam: clip.layout && 'cam' in clip.layout ? clip.layout.cam : DEFAULT_FACECAM,
  range: { start: clip.start, end: clip.end },
  subtitles: true,
  cuts: clip.cuts,
})

/** Typing targets and media players keep their own keys; shortcuts never fire there or with a modifier held. */
const OWN_KEYS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'])

function ignoredKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return true
  const target = event.target
  return target instanceof HTMLElement && (target.isContentEditable || OWN_KEYS.has(target.tagName))
}

/** One clip in focus: the video on stage, the current step and its next action beside it. */
export function ClipWorkspace({ runId, streamer, clip, total, job, onChange, onJobChange, onPrev, onNext, savedDraft, onDraftChange }: ClipWorkspaceProps) {
  const [step, setStep] = useState<Step>(() => currentStep(clip))
  const [draft, setDraft] = useState<Draft>(() => savedDraft ?? draftOf(clip))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sourceVideo = useRef<HTMLVideoElement>(null)
  const root = useRef<HTMLDivElement>(null)

  const rendering = clip.rendering === true
  const locked = busy || rendering
  /** A step that stopped being available (e.g. the clip was just rejected) falls back to review. */
  const view: Step = stepAvailable(step, clip) ? step : 'review'
  const flags = clipFlags(clip, job)
  const limits: TrimLimits = { min: clip.sourceStart, max: clip.sourceEnd, minLength: MIN_CLIP_SECONDS }
  const canCut = draft.kind !== 'none'
  const activeCuts = canCut ? draft.cuts : []
  const length = spansDuration(keptSpans(draft.range.start, draft.range.end, activeCuts))
  const initial = draftOf(clip)
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const trimming = view === 'trim' && clip.sourceFile !== null

  /** Review decisions stay possible while a render runs, as before the redesign. */
  const setStatus = async (status: 'approved' | 'rejected', toggle: boolean) => {
    if (busy) return
    const next = clip.status === status ? (toggle ? 'pending' : null) : status
    if (next === null) return
    setBusy(true)
    setError(null)
    try {
      onChange(await api.setStatus(runId, clip.rank, next))
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (locked) return
    const layout: LayoutInput = layoutInput(draft.kind, draft.cam)
    setBusy(true)
    setError(null)
    try {
      const saved = await api.render(runId, clip.rank, {
        layout,
        start: draft.range.start,
        end: draft.range.end,
        subtitles: draft.kind !== 'none' && draft.subtitles,
        cuts: activeCuts.filter((cut) => cutTouches(cut, draft.range.start, draft.range.end)),
      })
      setBusy(false)
      onChange(saved)
    } catch (reason: unknown) {
      setBusy(false)
      setError(errorMessage(reason))
    }
  }

  const changeRange = (range: TrimRange) => {
    const moved = range.start !== draft.range.start ? range.start : range.end
    setDraft((current) => ({ ...current, range }))
    const video = sourceVideo.current
    if (video) video.currentTime = Math.max(0, moved - clip.sourceStart)
  }

  useEffect(() => onDraftChange(clip.rank, dirty ? draft : null), [clip.rank, draft, dirty, onDraftChange])

  /** Switching clips remounts this workspace; keep keyboard focus inside it instead of dropping to the page. */
  useEffect(() => {
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [])

  const goToStep = (next: Step) => {
    setError(null)
    setStep(next)
  }

  // Latest handlers for the window listener, which subscribes once per clip.
  const keys = useRef({ trimming, draft, onPrev, onNext, setStatus, changeRange, locked })
  keys.current = { trimming, draft, onPrev, onNext, setStatus, changeRange, locked }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ignoredKey(event)) return
      const action = shortcut(event.key, event.shiftKey)
      if (!action) return
      const k = keys.current
      if ((action.kind === 'next' || action.kind === 'prev') && event.repeat) return
      if (action.kind === 'next') k.onNext?.()
      else if (action.kind === 'prev') k.onPrev?.()
      else if (action.kind === 'approve') void k.setStatus('approved', false)
      else if (action.kind === 'reject') void k.setStatus('rejected', false)
      else if (action.kind === 'nudge' && k.trimming && !k.locked) k.changeRange(nudgeRange(k.draft.range, action.handle, action.delta, limits))
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [clip.rank, limits.min, limits.max, limits.minLength])

  const vertical = clip.layout !== null

  return (
    <div ref={root} tabIndex={-1} className="grid gap-6 outline-none xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
      <section aria-label="Anteprima" className="min-w-0 space-y-3">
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

        {trimming && clip.sourceFile ? (
          usesCam(draft.kind) ? (
            <FacecamEditor
              src={mediaUrl(runId, clip.sourceFile, clip.version)}
              region={draft.cam}
              onChange={(cam) => setDraft((current) => ({ ...current, cam }))}
            />
          ) : (
            <video
              ref={sourceVideo}
              key={`source-${clip.version}`}
              src={mediaUrl(runId, clip.sourceFile, clip.version)}
              controls
              preload="metadata"
              className="aspect-video w-full rounded-[6px] bg-black"
            />
          )
        ) : clip.file ? (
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

        {trimming && <TrimStrip range={draft.range} limits={limits} peakAt={clip.peakAt} disabled={locked} onChange={changeRange} cuts={draft.cuts} canCut={canCut} onCuts={(cuts) => setDraft((current) => ({ ...current, cuts }))} />}
      </section>

      <section aria-label="Passi della clip" className="space-y-5 xl:sticky xl:top-[7.5rem] xl:self-start">
        <StepNav clip={clip} flags={flags} step={view} onStep={goToStep} />
        <div className="rounded-[6px] bg-hall-2 p-5">
          {view === 'review' && (
            <ReviewStep
              clip={clip}
              busy={locked}
              rendering={rendering}
              onStatus={(status) => void setStatus(status, true)}
              onNext={() => goToStep(currentStep(clip) === 'review' ? 'trim' : currentStep(clip))}
            />
          )}
          {view === 'trim' && (
            <TrimStep
              runId={runId}
              clip={clip}
              cam={draft.cam}
              kind={draft.kind}
              subtitles={draft.subtitles}
              length={length}
              dirty={dirty}
              busy={locked}
              tooShort={length < MIN_CLIP_SECONDS}
              error={error}
              onKind={(kind) => setDraft((current) => ({ ...current, kind }))}
              onSubtitles={(subtitles) => setDraft((current) => ({ ...current, subtitles }))}
              onSave={save}
              onReset={() => setDraft(initial)}
            />
          )}
          {view === 'publish' && (
            <div className="space-y-5">
              <PublishBox key={clip.version} runId={runId} streamer={streamer} clip={clip} onChange={onChange} job={job} onJobChange={onJobChange} />
              <Button tone={flags.sent ? 'sign' : 'neutral'} size="md" className="w-full justify-between" disabled={!onNext} onClick={() => onNext?.()}>
                Clip successiva
                <Icon name="arrowRight" />
              </Button>
            </div>
          )}
        </div>
        {error && view !== 'trim' && <ErrorNote>{error}</ErrorNote>}
        <p className="hidden items-center gap-2 text-xs text-ink-3 lg:flex">
          <Icon name="keyboard" className="size-3.5" />
          <Kbd>J</Kbd>/<Kbd>K</Kbd> clip · <Kbd>A</Kbd> approva · <Kbd>X</Kbd> scarta
        </p>
      </section>
    </div>
  )
}
