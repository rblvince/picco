import { describe, expect, it } from 'vitest'
import { busiestDay, latestDueSlot, nextSlots, slotTimesBetween, type Schedule } from '../src/core/calendar.ts'

const ROME = 'Europe/Rome'
const daily: Schedule = {
  timezone: ROME,
  paused: false,
  slots: [
    { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '13:00' },
    { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '19:00' },
  ],
}
const iso = (dates: readonly Date[]): string[] => dates.map((d) => d.toISOString())

describe('slotTimesBetween', () => {
  it('turns Rome wall-clock times into instants, winter time (UTC+1)', () => {
    // Wednesday 2026-12-02, 10:00 Rome
    const from = new Date('2026-12-02T09:00:00Z')
    const to = new Date('2026-12-03T23:00:00Z')
    expect(iso(slotTimesBetween(daily, from, to))).toEqual([
      '2026-12-02T12:00:00.000Z',
      '2026-12-02T18:00:00.000Z',
      '2026-12-03T12:00:00.000Z',
      '2026-12-03T18:00:00.000Z',
    ])
  })

  it('follows summer time (UTC+2)', () => {
    const from = new Date('2026-07-01T00:00:00Z')
    const to = new Date('2026-07-01T23:00:00Z')
    expect(iso(slotTimesBetween(daily, from, to))).toEqual(['2026-07-01T11:00:00.000Z', '2026-07-01T17:00:00.000Z'])
  })

  it('keeps 13:00 on the day the clocks change', () => {
    // Sunday 2026-03-29: Rome moves from UTC+1 to UTC+2 at 02:00
    const from = new Date('2026-03-28T23:00:00Z')
    const to = new Date('2026-03-29T21:59:00Z')
    expect(iso(slotTimesBetween(daily, from, to))).toEqual(['2026-03-29T11:00:00.000Z', '2026-03-29T17:00:00.000Z'])
  })

  it('only uses the weekdays each slot names', () => {
    const weekend: Schedule = { ...daily, slots: [{ days: ['sat', 'sun'], time: '10:30' }] }
    // Monday 2026-11-30 .. Sunday 2026-12-06
    const from = new Date('2026-11-29T23:00:00Z')
    const to = new Date('2026-12-06T22:59:00Z')
    expect(iso(slotTimesBetween(weekend, from, to))).toEqual(['2026-12-05T09:30:00.000Z', '2026-12-06T09:30:00.000Z'])
  })

  it('excludes the start and includes the end', () => {
    const slot = new Date('2026-12-02T12:00:00Z')
    expect(slotTimesBetween(daily, slot, slot)).toEqual([])
    expect(iso(slotTimesBetween(daily, new Date(slot.getTime() - 1), slot))).toEqual([slot.toISOString()])
  })
})

describe('nextSlots', () => {
  it('lists the next slots strictly after a moment, in order', () => {
    const now = new Date('2026-12-02T12:00:00Z') // exactly 13:00 Rome
    expect(iso(nextSlots(daily, now, 3))).toEqual([
      '2026-12-02T18:00:00.000Z',
      '2026-12-03T12:00:00.000Z',
      '2026-12-03T18:00:00.000Z',
    ])
  })

  it('gives nothing when the calendar has no slots', () => {
    expect(nextSlots({ ...daily, slots: [] }, new Date(), 4)).toEqual([])
  })

  it('reaches a slot that comes only once a week', () => {
    const sundays: Schedule = { ...daily, slots: [{ days: ['sun'], time: '20:00' }] }
    const now = new Date('2026-12-07T08:00:00Z') // Monday
    expect(iso(nextSlots(sundays, now, 2))).toEqual(['2026-12-13T19:00:00.000Z', '2026-12-20T19:00:00.000Z'])
  })
})

describe('latestDueSlot', () => {
  it('finds the slot that fell since the last check', () => {
    const since = new Date('2026-12-02T11:59:00Z')
    const now = new Date('2026-12-02T12:00:30Z')
    expect(latestDueSlot(daily, since, now)?.toISOString()).toBe('2026-12-02T12:00:00.000Z')
  })

  it('gives one slot, the latest, after the Mac slept through several', () => {
    const since = new Date('2026-12-01T10:00:00Z')
    const now = new Date('2026-12-02T20:00:00Z')
    expect(latestDueSlot(daily, since, now)?.toISOString()).toBe('2026-12-02T18:00:00.000Z')
  })

  it('gives nothing between slots', () => {
    expect(latestDueSlot(daily, new Date('2026-12-02T12:00:00Z'), new Date('2026-12-02T15:00:00Z'))).toBeNull()
  })

  it('gives nothing while paused', () => {
    const since = new Date('2026-12-02T11:59:00Z')
    const now = new Date('2026-12-02T12:00:30Z')
    expect(latestDueSlot({ ...daily, paused: true }, since, now)).toBeNull()
  })
})

describe('busiestDay', () => {
  it('counts the slots of the fullest weekday', () => {
    const schedule: Schedule = {
      ...daily,
      slots: [...daily.slots, { days: ['fri'], time: '22:00' }],
    }
    expect(busiestDay(schedule)).toBe(3)
    expect(busiestDay({ ...daily, slots: [] })).toBe(0)
  })
})
