const pad = (value: number): string => String(value).padStart(2, '0')

/** Seconds as m:ss or h:mm:ss, like a video player. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`
}

/** Seconds with tenths (m:ss.d or h:mm:ss.d), for trim handles that move by half a second. */
export function formatPrecise(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10))
  return `${formatClock(Math.floor(tenths / 10))}.${tenths % 10}`
}
