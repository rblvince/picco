/**
 * The publishing calendar: weekly wall-clock slots in one time zone, turned into instants.
 * Pure: no clock, no I/O. Daylight saving is handled through Intl, so 13:00 stays 13:00 all year.
 */

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]

export interface Slot {
  readonly days: readonly Weekday[]
  /** Wall-clock time, `HH:MM`, 24 h. */
  readonly time: string
}

export interface Schedule {
  readonly timezone: string
  readonly slots: readonly Slot[]
  readonly paused: boolean
}

const DAY_MS = 86_400_000
/** JS `getUTCDay()` order (Sunday first) mapped to our weekday names. */
const BY_UTC_DAY: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

interface LocalDate {
  readonly year: number
  readonly month: number
  readonly day: number
}

function zoneParts(timezone: string, at: Date): Record<string, number> {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  return Object.fromEntries(
    format
      .formatToParts(at)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  )
}

/** How far the zone's wall clock is ahead of UTC at a given instant, in ms. */
function offsetMs(timezone: string, at: Date): number {
  const p = zoneParts(timezone, at)
  const wallAsUtc = Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day ?? 1, p.hour ?? 0, p.minute ?? 0, p.second ?? 0)
  return wallAsUtc - Math.floor(at.getTime() / 1000) * 1000
}

/** The instant at which the zone's wall clock reads the given local date and time. */
function zonedInstant(timezone: string, date: LocalDate, hours: number, minutes: number): Date {
  const wall = Date.UTC(date.year, date.month - 1, date.day, hours, minutes)
  const first = wall - offsetMs(timezone, new Date(wall))
  // A second pass settles the offset when the first guess landed on the other side of a clock change.
  return new Date(wall - offsetMs(timezone, new Date(first)))
}

function localDate(timezone: string, at: Date): LocalDate {
  const p = zoneParts(timezone, at)
  return { year: p.year ?? 0, month: p.month ?? 1, day: p.day ?? 1 }
}

function addDays(date: LocalDate, days: number): LocalDate & { readonly weekday: Weekday } {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
    weekday: BY_UTC_DAY[utc.getUTCDay()] ?? 'mon',
  }
}

function parseTime(time: string): { hours: number; minutes: number } {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return { hours, minutes }
}

/** Every slot instant on one local day, in time order. */
function slotsOnDay(schedule: Schedule, date: LocalDate & { readonly weekday: Weekday }): Date[] {
  return schedule.slots
    .filter((slot) => slot.days.includes(date.weekday))
    .map((slot) => {
      const { hours, minutes } = parseTime(slot.time)
      return zonedInstant(schedule.timezone, date, hours, minutes)
    })
    .sort((a, b) => a.getTime() - b.getTime())
}

/** Slot instants after `from` (exclusive) up to `to` (inclusive), in order. */
export function slotTimesBetween(schedule: Schedule, from: Date, to: Date): Date[] {
  if (to.getTime() <= from.getTime()) return []
  const start = localDate(schedule.timezone, from)
  // One extra day each side covers zone offsets; the filter below trims to the exact window.
  const days = Math.ceil((to.getTime() - from.getTime()) / DAY_MS) + 2
  return Array.from({ length: days + 1 }, (_, i) => addDays(start, i - 1))
    .flatMap((date) => slotsOnDay(schedule, date))
    .filter((at) => at.getTime() > from.getTime() && at.getTime() <= to.getTime())
}

/** The next `count` slot instants strictly after `after`. Empty when the calendar has no slots. */
export function nextSlots(schedule: Schedule, after: Date, count: number): Date[] {
  if (count <= 0 || !schedule.slots.some((slot) => slot.days.length > 0)) return []
  const found: Date[] = []
  let windowStart = after
  // Each week holds at least one slot, so this ends after at most `count` weeks.
  while (found.length < count) {
    const windowEnd = new Date(windowStart.getTime() + 7 * DAY_MS)
    found.push(...slotTimesBetween(schedule, windowStart, windowEnd))
    windowStart = windowEnd
  }
  return found.slice(0, count)
}

/**
 * The latest slot that fell after `since` and by `now`, or null. Several missed slots (the Mac
 * slept) collapse into one, so the scheduler never sends a burst.
 */
export function latestDueSlot(schedule: Schedule, since: Date, now: Date): Date | null {
  if (schedule.paused) return null
  return slotTimesBetween(schedule, since, now).at(-1) ?? null
}

/** The number of slots on the fullest weekday. */
export function busiestDay(schedule: Schedule): number {
  return Math.max(0, ...WEEKDAYS.map((day) => schedule.slots.filter((slot) => slot.days.includes(day)).length))
}
