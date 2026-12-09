import type { RunClip } from '../lib/api.ts'
import { formatClock, formatPrecise } from '../lib/format.ts'
import { MAX_REJECT_REASONS, REJECT_REASONS, type RejectReason } from '../../../src/core/reject-reasons.ts'
import { LAYOUT_LABELS, REJECT_REASON_LABELS } from '../lib/labels.ts'
import { houseEditing, stepAvailable, STEPS, type ClipFlags, type Step } from '../lib/workflow.ts'
import { Icon, type IconName } from './icons.tsx'
import { Button, Kbd } from './ui.tsx'

const STEP_META: Record<Step, { readonly label: string; readonly icon: IconName }> = {
  review: { label: 'Rivedi', icon: 'eye' },
  trim: { label: 'Ritocca', icon: 'scissors' },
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

/** Rivedi → Ritocca → Pubblica: the current step is the yellow sign, finished ones carry a check. */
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
  readonly onReason: (reason: RejectReason) => void
  readonly onNext: () => void
}

export function ReviewStep({ clip, busy, rendering, onStatus, onReason, onNext }: ReviewStepProps) {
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
      {clip.status === 'rejected' && <ReasonChips selected={clip.reasons} busy={busy} onReason={onReason} />}
      <EditNote clip={clip} rendering={rendering} />
      {clip.file === null ? (
        <p className="text-sm text-ink-2">Clip non tagliata (solo analisi): si può solo approvare o scartare.</p>
      ) : approved && houseEditing(clip) ? null : approved ? (
        <Button tone="sign" size="lg" className="w-full justify-between" onClick={onNext}>
          {clip.subtitles ? 'Avanti: pubblica' : 'Ritocca a mano'}
          <Icon name="arrowRight" className="size-5" />
        </Button>
      ) : (
        <p className="text-sm text-ink-2">Approvi la clip: Picco la monta da solo nello stile di casa, poi si pubblica.</p>
      )}
    </div>
  )
}

/** What the server is doing with the clip: the house-style edit, a hand render, or a failed edit. */
function EditNote({ clip, rendering }: { readonly clip: RunClip; readonly rendering: boolean }) {
  const text =
    clip.editing === 'queued'
      ? 'In coda per il montaggio nello stile di casa: parte appena finisce la clip prima.'
      : clip.editing === 'editing'
        ? 'In montaggio nello stile di casa: la clip si aggiorna da sola quando è pronta.'
        : clip.editing === 'failed'
          ? 'Il montaggio automatico non è riuscito: può ritoccarla a mano o approvarla di nuovo per riprovare.'
          : rendering
            ? 'Render in corso: la clip si aggiorna da sola quando ha finito.'
            : null
  if (!text) return null
  return (
    <p aria-live="polite" className={`text-sm ${clip.editing === 'failed' ? 'text-stop' : 'text-info'}`}>
      {text}
    </p>
  )
}

interface ReasonChipsProps {
  readonly selected: readonly RejectReason[]
  readonly busy: boolean
  readonly onReason: (reason: RejectReason) => void
}

/** Optional labels for a rejection, so Picco can learn what the user skips. */
function ReasonChips({ selected, busy, onReason }: ReasonChipsProps) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs text-ink-3">
        Perché? (facoltativo, fino a {MAX_REJECT_REASONS}: un motivo in più sostituisce il più vecchio)
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {REJECT_REASONS.map((reason, index) => {
          const on = selected.includes(reason)
          return (
            <button
              key={reason}
              type="button"
              aria-pressed={on}
              // aria-disabled, not disabled: a disabled button loses keyboard focus while the save runs.
              aria-disabled={busy}
              aria-keyshortcuts={String(index + 1)}
              onClick={() => {
                if (!busy) onReason(reason)
              }}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 text-sm transition-colors aria-disabled:opacity-50 ${
                on ? 'border-stop bg-stop/15 text-ink' : 'border-line text-ink-2 hover:border-ink-3 hover:text-ink'
              }`}
            >
              <span aria-hidden="true">
                <Kbd>{index + 1}</Kbd>
              </span>
              {REJECT_REASON_LABELS[reason]}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
