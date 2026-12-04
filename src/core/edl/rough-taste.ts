/**
 * Taste for «Sgrossa» (spec M8): every applied proposal records which cuts the user kept and which they turned
 * off; from enough of those choices the proposal learns its thresholds. Pure.
 */
import { DEFAULT_ROUGH_TUNING, ROUGH_BREATH_SECONDS, type RoughReason, type RoughTuning } from './rough.ts'

/** One proposed cut and what the user did with it. `seconds` is the cut's own length. */
export interface RoughVerdict {
  readonly reason: RoughReason
  readonly seconds: number
  readonly accepted: boolean
}

/** Fewer choices than this (overall, or of one kind) teach nothing yet. */
export const MIN_VERDICTS = 20
/** A kind of cut kept less often than this is proposed turned off. */
const SKIP_BELOW_RATE = 0.25
/** Only these may start off: the head and the tail shape the clip, the pauses and fillers only polish it. */
const SWITCHABLE: readonly RoughReason[] = ['pause', 'filler']
/** A learned shortest pause stays within these bounds, however odd the record. */
const PAUSE_BOUNDS = { min: 0.2, max: 2 } as const

const round3 = (value: number): number => Math.round(value * 1000) / 1000
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)

/** Errors of «propose a pause iff its length ≥ t» against the record. */
const misses = (pauses: readonly { length: number; accepted: boolean }[], t: number): number =>
  pauses.filter(({ length, accepted }) => accepted !== length >= t).length

/**
 * The shortest pause that best separates the kept pauses from the turned-off ones (lengths before the breaths,
 * as `pauseCuts` measures them). Among equally good thresholds, the one nearest the default.
 */
function learnMinPause(verdicts: readonly RoughVerdict[]): number {
  const pauses = verdicts.filter((v) => v.reason === 'pause').map((v) => ({ length: v.seconds + 2 * ROUGH_BREATH_SECONDS, accepted: v.accepted }))
  if (pauses.length < MIN_VERDICTS) return DEFAULT_ROUGH_TUNING.minPause
  const lengths = [...new Set(pauses.map((p) => p.length))].sort((a, b) => a - b)
  const midpoints = lengths.slice(1).map((length, i) => ((lengths[i] as number) + length) / 2)
  const fallback = DEFAULT_ROUGH_TUNING.minPause
  const best = [fallback, ...midpoints].reduce((chosen, t) => {
    const diff = misses(pauses, t) - misses(pauses, chosen)
    return diff < 0 || (diff === 0 && Math.abs(t - fallback) < Math.abs(chosen - fallback)) ? t : chosen
  }, fallback)
  return round3(clamp(best, PAUSE_BOUNDS.min, PAUSE_BOUNDS.max))
}

function learnOffByDefault(verdicts: readonly RoughVerdict[]): RoughReason[] {
  return SWITCHABLE.filter((reason) => {
    const ofKind = verdicts.filter((v) => v.reason === reason)
    return ofKind.length >= MIN_VERDICTS && ofKind.filter((v) => v.accepted).length / ofKind.length < SKIP_BELOW_RATE
  })
}

/** The tuning the record teaches; the defaults (with the count) until there are MIN_VERDICTS choices. */
export function learnRoughTuning(verdicts: readonly RoughVerdict[]): RoughTuning {
  if (verdicts.length < MIN_VERDICTS) return { ...DEFAULT_ROUGH_TUNING, samples: verdicts.length }
  return { minPause: learnMinPause(verdicts), offByDefault: learnOffByDefault(verdicts), samples: verdicts.length }
}
