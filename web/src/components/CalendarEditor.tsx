import { useState } from 'react'
import { WEEKDAYS } from '../../../src/core/calendar.ts'
import { api, errorMessage, type Schedule } from '../lib/api.ts'
import { WEEKDAY_LABELS, WEEKDAY_NAMES, addSlot, removeSlot, setSlotTime, toggleDay } from '../lib/library.ts'
import { Icon } from './icons.tsx'
import { Button, ErrorNote } from './ui.tsx'

const NEW_SLOT_TIME = '19:00'

const sameSchedule = (a: Schedule, b: Schedule): boolean => JSON.stringify(a) === JSON.stringify(b)

interface CalendarEditorProps {
  readonly saved: Schedule
  readonly dailyLimit: number
  readonly onSaved: (schedule: Schedule) => void
}

/** Weekly slots: on each, the scheduler sends the first ready clip of the queue to the TikTok inbox. */
export function CalendarEditor({ saved, dailyLimit, onSaved }: CalendarEditorProps) {
  const [draft, setDraft] = useState(saved)
  const [base, setBase] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The calendar changed elsewhere: follow it, unless there are edits here that would be lost.
  if (!sameSchedule(base, saved)) {
    setBase(saved)
    if (sameSchedule(draft, base)) setDraft(saved)
  }
  const dirty = !sameSchedule(draft, saved)

  const save = async (next: Schedule) => {
    setSaving(true)
    setError(null)
    try {
      const stored = await api.saveSchedule(next)
      setDraft(stored)
      onSaved(stored)
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 rounded-[4px] bg-hall-3 px-3 py-2.5">
        <p className="text-sm text-ink-2">
          {saved.paused ? 'In pausa: nessun invio automatico.' : 'Attivo: invia la prossima clip pronta a ogni fascia.'}
        </p>
        <Button
          size="sm"
          tone={saved.paused ? 'go' : 'stop'}
          disabled={saving || dirty}
          title={dirty ? 'Prima salva o annulla le modifiche alle fasce' : undefined}
          onClick={() => save({ ...saved, paused: !saved.paused })}
        >
          {saved.paused ? 'Riprendi' : 'Metti in pausa'}
        </Button>
      </div>

      <ul className="space-y-3">
        {draft.slots.map((slot, index) => (
          <li key={index} className="flex flex-wrap items-center gap-3">
            <label className="sr-only" htmlFor={`slot-time-${index}`}>
              Orario della fascia {index + 1}
            </label>
            <input
              id={`slot-time-${index}`}
              type="time"
              value={slot.time}
              disabled={saving}
              onChange={(event) => setDraft(setSlotTime(draft, index, event.target.value))}
              className="h-9 rounded-[4px] bg-hall-3 px-2 font-mono text-sm text-ink tabular-nums"
            />
            <div role="group" aria-label={`Giorni della fascia ${index + 1}`} className="flex gap-1">
              {WEEKDAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  aria-pressed={slot.days.includes(day)}
                  disabled={saving}
                  aria-label={WEEKDAY_NAMES[day]}
                  title={WEEKDAY_NAMES[day]}
                  onClick={() => setDraft(toggleDay(draft, index, day))}
                  className="grid size-8 place-items-center rounded-[4px] bg-hall-3 text-xs font-semibold text-ink-3 transition-colors hover:text-ink aria-pressed:bg-sign aria-pressed:text-sign-ink"
                >
                  {WEEKDAY_LABELS[day]}
                </button>
              ))}
            </div>
            <Button size="sm" tone="quiet" aria-label={`Rimuovi la fascia ${index + 1} (${slot.time})`} disabled={saving} onClick={() => setDraft(removeSlot(draft, index))}>
              <Icon name="x" />
            </Button>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={saving} onClick={() => setDraft(addSlot(draft, NEW_SLOT_TIME))}>
          Aggiungi fascia
        </Button>
        {dirty && (
          <>
            <Button size="sm" tone="sign" disabled={saving} onClick={() => save(draft)}>
              {saving ? 'Salvataggio…' : 'Salva calendario'}
            </Button>
            <Button size="sm" tone="quiet" disabled={saving} onClick={() => setDraft(saved)}>
              Annulla
            </Button>
          </>
        )}
      </div>
      <p className="text-xs text-ink-3">
        Orari in {saved.timezone}. TikTok accetta al massimo {dailyLimit} bozze ogni 24 ore.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}
