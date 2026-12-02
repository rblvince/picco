import type { RunClip } from '../lib/api.ts'
import { formatClock, formatPrecise } from '../lib/format.ts'
import { LAYOUT_LABELS } from '../lib/labels.ts'
import { stepAvailable, STEPS, type ClipFlags, type Step } from '../lib/workflow.ts'
import { Icon, type IconName } from './icons.tsx'
import { Button, Kbd } from './ui.tsx'

const STEP_META: Record<Step, { readonly label: string; readonly icon: IconName }> = {
  review: { label: 'Rivedi', icon: 'eye' },
  trim: { label: 'Monta', icon: 'scissors' },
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

/** Rivedi → Monta → Pubblica: the current step is the yellow sign, finished ones carry a check. */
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
