import { describe, expect, it } from 'vitest'
import type { Schedule } from '../../src/core/calendar.ts'
import { WEEKDAYS } from '../../src/core/calendar.ts'
import { WEEKDAY_LABELS, addSlot, removeSlot, setSlotTime, slotLabel, toggleDay } from '../../web/src/lib/library.ts'

const ROME = 'Europe/Rome'
/** Wednesday 2026-12-02, 10:00 in Rome. */
const NOW = new Date('2026-12-02T09:00:00Z')

const schedule: Schedule = {
  timezone: ROME,
  paused: false,
  slots: [{ days: ['mon', 'wed'], time: '13:00' }],
}

describe('slotLabel', () => {
  it('names today and tomorrow, and spells out later days', () => {
    expect(slotLabel('2026-12-02T12:00:00Z', NOW, ROME)).toBe('oggi alle 13:00')
    expect(slotLabel('2026-12-03T18:00:00Z', NOW, ROME)).toBe('domani alle 19:00')
    expect(slotLabel('2026-12-05T12:00:00Z', NOW, ROME)).toBe('sab 5 dic alle 13:00')
  })

  it('uses the calendar time zone, not UTC, to tell the day', () => {
    // 23:30 UTC on the 2nd is already 00:30 on the 3rd in Rome.
    expect(slotLabel('2026-12-02T23:30:00Z', NOW, ROME)).toBe('domani alle 00:30')
  })
})

describe('calendar editing', () => {
  it('toggles a day on and off without touching the original', () => {
    const on = toggleDay(schedule, 0, 'fri')
    expect(on.slots[0]?.days).toEqual(['mon', 'wed', 'fri'])
    expect(toggleDay(on, 0, 'mon').slots[0]?.days).toEqual(['wed', 'fri'])
    expect(schedule.slots[0]?.days).toEqual(['mon', 'wed'])
  })

  it('keeps the days in week order', () => {
    expect(toggleDay(schedule, 0, 'tue').slots[0]?.days).toEqual(['mon', 'tue', 'wed'])
  })

  it('adds a slot on every day, changes its time and removes it', () => {
    const added = addSlot(schedule, '19:00')
    expect(added.slots[1]).toEqual({ days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '19:00' })
    expect(setSlotTime(added, 1, '20:30').slots[1]?.time).toBe('20:30')
    expect(removeSlot(added, 0).slots).toEqual([added.slots[1]])
  })
})

describe('weekday labels', () => {
  it('tells every day apart, Tuesday and Wednesday included', () => {
    const labels = WEEKDAYS.map((day) => WEEKDAY_LABELS[day])
    expect(new Set(labels).size).toBe(WEEKDAYS.length)
    expect(labels).toEqual(['Lu', 'Ma', 'Me', 'Gi', 'Ve', 'Sa', 'Do'])
  })
})
