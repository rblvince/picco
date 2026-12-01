import { durationAdvice } from '../../../src/core/clips.ts'
import type { RunClip } from '../lib/api.ts'
import { formatClock, formatPrecise } from '../lib/format.ts'
import { LAYOUT_LABELS, MIN_CLIP_SECONDS, layoutInput, usesCam, type LayoutKind } from '../lib/labels.ts'
import { previewAt } from '../lib/preview.ts'
import type { Region } from '../lib/region.ts'
import { stepAvailable, STEPS, type ClipFlags, type Step } from '../lib/workflow.ts'
import { FormatPreview } from './FormatPreview.tsx'
import { Icon, type IconName } from './icons.tsx'
import { LayoutPicker } from './LayoutPicker.tsx'
import { Button, ErrorNote, Kbd } from './ui.tsx'

const STEP_META: Record<Step, { readonly label: string; readonly icon: IconName }> = {
  review: { label: 'Rivedi', icon: 'eye' },
  trim: { label: 'Ritaglia', icon: 'scissors' },
  publish: { label: 'Pubblica', icon: 'send' },
}

const stepDone = (step: Step, flags: ClipFlags): boolean =>
  step === 'review' ? flags.approved : step === 'trim' ? flags.subtitled : flags.sent

interface StepNavProps {
  readonly clip: RunClip
  readonly flags: ClipFlags
  readonly step: Step
  readonly onStep: (step: Step) => void
}

/** Rivedi → Ritaglia → Pubblica: the current step is the yellow sign, finished ones carry a check. */
export function StepNav({ clip, flags, step, onStep }: StepNavProps) {
  return (
    <ol className="grid grid-cols-3 gap-1">
      {STEPS.map((item, index) => {
        const current = item === step
        const done = stepDone(item, flags)
        return (
          <li key={item}>
            <button
              type="button"
              aria-current={current ? 'step' : undefined}
              disabled={!stepAvailable(item, clip)}
              onClick={() => onStep(item)}
              className={`flex h-11 w-full items-center gap-2 rounded-[4px] px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                current ? 'bg-sign text-sign-ink' : 'bg-hall-3 text-ink-2 hover:text-ink'
              }`}
            >
              <span className={`grid size-5 place-items-center rounded-[3px] font-mono text-xs ${current ? 'bg-sign-ink text-sign' : done ? 'bg-go text-sign-ink' : 'bg-hall text-ink-2'}`}>
                {done && !current ? <Icon name="check" className="size-3.5" /> : index + 1}
              </span>
              {STEP_META[item].label}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

interface ReviewStepProps {
  readonly clip: RunClip
  readonly busy: boolean
  readonly rendering: boolean
  readonly onStatus: (status: 'approved' | 'rejected') => void
  readonly onNext: () => void
}

export function ReviewStep({ clip, busy, rendering, onStatus, onNext }: ReviewStepProps) {
  const approved = clip.status === 'approved'
  const facts: readonly (readonly [string, string])[] = [
    ['Hype', clip.score.toFixed(1)],
    ['Picco', formatClock(clip.peakAt)],
    ['Durata', `${formatPrecise(clip.end - clip.start)}`],
    ['Formato', clip.layout ? LAYOUT_LABELS[clip.layout.kind] : LAYOUT_LABELS.none],
  ]
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[4px] bg-line">
        {facts.map(([label, value]) => (
          <div key={label} className="bg-hall-2 px-3 py-2.5">
            <dt className="text-xs text-ink-3">{label}</dt>
            <dd className="mt-0.5 font-mono text-base text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid grid-cols-2 gap-2">
        <Button tone="go" size="lg" aria-pressed={approved} disabled={busy} onClick={() => onStatus('approved')}>
          <Icon name="check" />
          Approva
          <Kbd>A</Kbd>
        </Button>
        <Button tone="stop" size="lg" aria-pressed={clip.status === 'rejected'} disabled={busy} onClick={() => onStatus('rejected')}>
          <Icon name="x" />
          Scarta
          <Kbd>X</Kbd>
        </Button>
      </div>
      {rendering && (
        <p aria-live="polite" className="text-sm text-info">
          Render in corso: la clip si aggiorna da sola quando ha finito.
        </p>
      )}
      {clip.file === null ? (
        <p className="text-sm text-ink-2">Clip non tagliata (solo analisi): si può solo approvare o scartare.</p>
      ) : approved ? (
        <Button tone="sign" size="lg" className="w-full justify-between" onClick={onNext}>
          {clip.subtitles ? 'Avanti: pubblica' : 'Avanti: ritaglia e sottotitola'}
          <Icon name="arrowRight" className="size-5" />
        </Button>
      ) : (
        <p className="text-sm text-ink-2">Approvi la clip per passare al ritaglio e alla pubblicazione.</p>
      )}
    </div>
  )
}

interface TrimStepProps {
  readonly runId: string
  readonly clip: RunClip
  readonly cam: Region
  readonly kind: LayoutKind
  readonly subtitles: boolean
  readonly length: number
  readonly dirty: boolean
  readonly busy: boolean
  readonly tooShort: boolean
  readonly error: string | null
  readonly onKind: (kind: LayoutKind) => void
  readonly onSubtitles: (on: boolean) => void
  readonly onSave: () => void
  readonly onReset: () => void
}

export function TrimStep({ runId, clip, cam, kind, subtitles, length, dirty, busy, tooShort, error, onKind, onSubtitles, onSave, onReset }: TrimStepProps) {
  const vertical = kind !== 'none'
  const layout = layoutInput(kind, cam)
  const preview = layout.kind !== 'none' && clip.sourceFile ? layout : null
  const advice = durationAdvice(length)
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink">Formato</h3>
        <LayoutPicker name={`layout-${clip.rank}`} value={kind} onChange={onKind} disabled={busy} />
        {usesCam(kind) && <p className="text-xs text-ink-2">Trascini il riquadro sulla webcam; l&apos;angolo in basso a destra lo ridimensiona.</p>}
        {preview && <FormatPreview runId={runId} rank={clip.rank} layout={preview} at={previewAt(clip)} />}
      </div>

      <label className={`flex items-start gap-3 rounded-[4px] bg-hall-3 p-3 text-sm ${vertical ? 'cursor-pointer text-ink' : 'text-ink-3'}`}>
        <input
          type="checkbox"
          checked={vertical && subtitles}
          disabled={!vertical || busy}
          onChange={(event) => onSubtitles(event.target.checked)}
          className="mt-0.5 size-4 accent-(--color-sign)"
        />
        <span>
          <span className="flex items-center gap-1.5 font-semibold">
            <Icon name="captions" />
            Sottotitoli automatici
          </span>
          <span className="mt-0.5 block text-xs text-ink-2">
            {vertical ? 'Trascrizione con whisper: il primo render della clip richiede più tempo.' : 'Disponibili solo nel formato 9:16.'}
          </span>
        </span>
      </label>

      <div className="space-y-1">
        <p className="font-mono text-sm text-ink tabular-nums">
          Durata {formatPrecise(length)} <span className="text-ink-3">· picco a {formatClock(clip.peakAt)}</span>
        </p>
        <p aria-live="polite" className="min-h-5 text-xs text-sign">
          {tooShort ? `La clip deve durare almeno ${MIN_CLIP_SECONDS} secondi.` : advice}
        </p>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="space-y-2">
        <Button tone="sign" size="lg" className="w-full justify-between" onClick={onSave} disabled={busy || tooShort}>
          {busy ? 'Rendering…' : 'Salva e renderizza'}
          <Icon name="save" className="size-5" />
        </Button>
        <Button tone="quiet" size="sm" className="w-full" onClick={onReset} disabled={busy || !dirty}>
          <Icon name="reset" />
          Annulla le modifiche
        </Button>
      </div>
    </div>
  )
}
