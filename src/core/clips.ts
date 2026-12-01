import type { Clip, Peak } from './types.ts'

export interface ClipOptions {
  readonly durationSeconds: number
  /** Chat reacts late: start the clip this long before the burst begins. */
  readonly leadInSeconds?: number
  readonly tailSeconds?: number
  readonly minDurationSeconds?: number
  readonly maxDurationSeconds?: number
  readonly maxClips?: number
}

/** TikTok rewards short, complete moments: 15-35 s, opening close to the reaction. */
const DEFAULTS = {
  leadInSeconds: 12,
  tailSeconds: 6,
  minDurationSeconds: 18,
  maxDurationSeconds: 35,
  maxClips: 5,
} as const

const round3 = (value: number): number => Math.round(value * 1000) / 1000

function windowFor(peak: Peak, opts: Required<ClipOptions>): Clip {
  const rawStart = peak.start - opts.leadInSeconds
  const rawEnd = peak.end + opts.tailSeconds
  const length = rawEnd - rawStart

  const [start, end] =
    length > opts.maxDurationSeconds
      ? // Long moment: keep the build-up that leads into the strongest reaction.
        [peak.peakAt + opts.tailSeconds - opts.maxDurationSeconds, peak.peakAt + opts.tailSeconds]
      : [rawStart, Math.max(rawEnd, rawStart + opts.minDurationSeconds)]

  return { ...clampToVod(start, end, opts.durationSeconds), peakAt: peak.peakAt, score: peak.score }
}

function clampToVod(start: number, end: number, duration: number): { start: number; end: number } {
  const shiftedRight = start < 0 ? { start: 0, end: end - start } : { start, end }
  const shiftedLeft =
    shiftedRight.end > duration
      ? { start: Math.max(0, shiftedRight.start - (shiftedRight.end - duration)), end: duration }
      : shiftedRight
  return { start: round3(shiftedLeft.start), end: round3(shiftedLeft.end) }
}

const overlaps = (a: Clip, b: Clip): boolean => a.start < b.end && b.start < a.end

/** Turns peaks into non-overlapping clip windows, best score first. */
export function selectClips(peaks: readonly Peak[], options: ClipOptions): Clip[] {
  const opts: Required<ClipOptions> = { ...DEFAULTS, ...options }
  if (opts.durationSeconds < opts.minDurationSeconds) return []

  const ranked = peaks.map((peak) => windowFor(peak, opts)).sort((a, b) => b.score - a.score)

  return ranked.reduce<Clip[]>((chosen, candidate) => {
    if (chosen.length >= opts.maxClips) return chosen
    return chosen.some((clip) => overlaps(clip, candidate)) ? chosen : [...chosen, candidate]
  }, [])
}

/** The length TikTok rewards: long enough to land the moment, short enough to be watched to the end. */
export const TIKTOK_MIN_SECONDS = 15
export const TIKTOK_MAX_SECONDS = 35

/** A gentle warning for clips outside the TikTok sweet spot; null when the length is fine. */
export function durationAdvice(seconds: number): string | null {
  if (seconds < TIKTOK_MIN_SECONDS) return `Clip breve: su TikTok rendono meglio ${TIKTOK_MIN_SECONDS}–${TIKTOK_MAX_SECONDS}s`
  if (seconds > TIKTOK_MAX_SECONDS) return `Clip lunga: oltre ${TIKTOK_MAX_SECONDS}s molti scorrono via prima della fine`
  return null
}
