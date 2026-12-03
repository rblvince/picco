/** Pure helpers for the Libreria page: slot labels and immutable calendar edits. */
import { WEEKDAYS, type Schedule, type Slot, type Weekday } from '../../../src/core/calendar.ts'
import type { EntryState } from '../../../src/core/library.ts'

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: 'Lu',
  tue: 'Ma',
  wed: 'Me',
  thu: 'Gi',
  fri: 'Ve',
  sat: 'Sa',
  sun: 'Do',
}

export const WEEKDAY_NAMES: Record<Weekday, string> = {
  mon: 'lunedì',
  tue: 'martedì',
  wed: 'mercoledì',
  thu: 'giovedì',
  fri: 'venerdì',
  sat: 'sabato',
  sun: 'domenica',
}

export const ENTRY_STATE_LABELS: Record<EntryState, string> = {
  queued: 'In coda',
  sending: 'Invio in corso',
  inbox: 'Bozza su TikTok',
  due: 'Da postare · Jarvis',
  published: 'Pubblicata',
  failed: 'Invio fallito',
}

const DAY_MS = 86_400_000

const dayKey = (timezone: string, at: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/** "oggi alle 13:00", "domani alle 19:00", or "sab 5 dic alle 13:00", in the calendar's time zone. */
export function slotLabel(iso: string, now: Date, timezone: string): string {
  const at = new Date(iso)
  const time = new Intl.DateTimeFormat('it-IT', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  const day = dayKey(timezone, at)
  if (day === dayKey(timezone, now)) return `oggi alle ${time}`
  if (day === dayKey(timezone, new Date(now.getTime() + DAY_MS))) return `domani alle ${time}`
  const date = new Intl.DateTimeFormat('it-IT', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short' })
    .format(at)
    .replaceAll('.', '')
  return `${date} alle ${time}`
}

const replaceSlot = (schedule: Schedule, index: number, change: (slot: Slot) => Slot): Schedule => ({
  ...schedule,
  slots: schedule.slots.map((slot, i) => (i === index ? change(slot) : slot)),
})

/** Turns a weekday on or off for one slot, keeping the days in week order. */
export function toggleDay(schedule: Schedule, index: number, day: Weekday): Schedule {
  return replaceSlot(schedule, index, (slot) => {
    const days = slot.days.includes(day) ? slot.days.filter((d) => d !== day) : [...slot.days, day]
    return { ...slot, days: WEEKDAYS.filter((d) => days.includes(d)) }
  })
}

export function setSlotTime(schedule: Schedule, index: number, time: string): Schedule {
  return replaceSlot(schedule, index, (slot) => ({ ...slot, time }))
}

/** A new slot starts on every day of the week. */
export function addSlot(schedule: Schedule, time: string): Schedule {
  return { ...schedule, slots: [...schedule.slots, { days: [...WEEKDAYS], time }] }
}

export function removeSlot(schedule: Schedule, index: number): Schedule {
  return { ...schedule, slots: schedule.slots.filter((_, i) => i !== index) }
}
