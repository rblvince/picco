/** Shared bits of the ASS (libass) scripts burned into the 1080x1920 vertical clips. */

export const FRAME_W = 1080
export const FRAME_H = 1920

/**
 * Picco acid yellow, #FFE01A, in the BGR order ASS expects. The brightest accent on any background,
 * and unlike pink it cannot be mistaken for the red of the TikTok interface.
 */
export const PICCO_YELLOW_BGR = '1AE0FF'

const CENTISECONDS = 100
const pad2 = (value: number): string => String(value).padStart(2, '0')

export function formatAssTime(seconds: number): string {
  const total = Math.round(Math.max(0, seconds) * CENTISECONDS)
  const cs = total % CENTISECONDS
  const s = Math.floor(total / CENTISECONDS) % 60
  const m = Math.floor(total / (CENTISECONDS * 60)) % 60
  const h = Math.floor(total / (CENTISECONDS * 3600))
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`
}

/** Free text (transcript, caption) must never become ASS override tags. Uppercased unless told otherwise. */
export function sanitizeAssText(text: string, upper = true): string {
  const safe = text.replace(/[\r\n]+/g, ' ').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\\/g, '')
  return upper ? safe.toLocaleUpperCase('it-IT') : safe
}

/** A filled rectangle drawn with the ASS vector commands. */
export const rect = (width: number, height: number): string => `m 0 0 l ${width} 0 ${width} ${height} 0 ${height}`

export const dialogue = (layer: number, start: number, end: number, style: string, text: string): string =>
  `Dialogue: ${layer},${formatAssTime(start)},${formatAssTime(end)},${style},,0,0,0,,${text}`
