import { useId, useState, type KeyboardEvent } from 'react'
import { EASES, type Ease } from '../../../../src/core/edl/types.ts'
import { fromDisplay, toDisplay, type Field, type PropertyState } from '../../lib/editor/inspector.ts'

type Props = {
  readonly field: Field
  readonly state: PropertyState
  readonly disabled: boolean
  readonly onValue: (value: number) => void
  readonly onToggleKey: () => void
  readonly onEase: (ease: Ease) => void
}

const EASE_LABELS: Readonly<Record<Ease, string>> = {
  linear: 'Lineare',
  easeIn: 'Entrata morbida',
  easeOut: 'Uscita morbida',
  easeInOut: 'Morbida',
  hold: 'Tieni',
}

/** ◆ filled: a keyframe on this frame. ◇: animated, none here. Dim ◇: a constant. */
const diamondOf = (state: PropertyState): string => (state.keyframe ? '◆' : '◇')

/**
 * One transform property: a number committed on Enter or blur (Esc restores it), the ◆ keyframe button,
 * and the curve of the keyframe under the playhead.
 */
export function KeyframeField({ field, state, disabled, onValue, onToggleKey, onEase }: Props) {
  const id = useId()
  const shown = toDisplay(field.prop, state.value)
  const [draft, setDraft] = useState<string | null>(null)

  const commit = (): void => {
    if (draft === null) return
    setDraft(null)
    const parsed = Number(draft.replace(',', '.'))
    if (draft.trim() === '' || !Number.isFinite(parsed)) return
    const value = fromDisplay(field.prop, parsed)
    if (value !== state.value) onValue(value)
  }

  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape') {
      setDraft(null)
      event.currentTarget.blur()
    }
  }

  const keyLabel = state.keyframe ? `Togli il keyframe di ${field.label}` : `Aggiungi un keyframe di ${field.label}`

  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2">
      <label htmlFor={id} className="text-xs text-ink-2">
        {field.label}
      </label>
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={draft ?? String(shown)}
          disabled={disabled}
          onFocus={(event) => {
            setDraft(String(shown))
            event.currentTarget.select()
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={onKey}
          className="w-full min-w-0 rounded-[4px] bg-hall-3 px-2 py-1 font-mono text-sm text-ink tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-sign disabled:opacity-50"
        />
        <span className="w-5 text-xs text-ink-3">{field.unit}</span>
      </div>
      <button
        type="button"
        disabled={disabled || !field.animatable}
        onClick={onToggleKey}
        aria-label={keyLabel}
        aria-pressed={state.keyframe !== null}
        title={field.animatable ? keyLabel : `${field.label} di un testo non si anima`}
        className={`grid size-7 place-items-center rounded-[4px] text-base leading-none outline-none focus-visible:ring-2 focus-visible:ring-sign disabled:cursor-not-allowed disabled:opacity-30 ${
          state.animated ? 'text-sign hover:bg-hall-3' : 'text-ink-3 hover:bg-hall-3 hover:text-ink-2'
        }`}
      >
        {diamondOf(state)}
      </button>
      {state.keyframe && (
        <select
          aria-label={`Curva del keyframe di ${field.label}`}
          value={state.keyframe.ease}
          disabled={disabled}
          onChange={(event) => onEase(event.target.value as Ease)}
          className="col-span-2 col-start-2 rounded-[4px] bg-hall-3 px-2 py-1 text-xs text-ink-2 outline-none focus-visible:ring-2 focus-visible:ring-sign"
        >
          {EASES.map((ease) => (
            <option key={ease} value={ease}>
              {EASE_LABELS[ease]}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
