/**
 * Which of the «Sgrossa» proposal's cuts the user keeps (spec M3): each starts on, or off for the kinds the user
 * usually turns off (spec M8); `flipped` holds the cuts switched from where they started.
 */
import type { RoughCut, RoughReason } from '../../../../src/core/edl/rough.ts'
import type { RoughVerdict } from '../../../../src/core/edl/rough-taste.ts'

export const ROUGH_LABELS: Readonly<Record<RoughReason, string>> = {
  head: 'Attacco',
  tail: 'Coda',
  pause: 'Pausa',
  filler: 'Intercalare',
}

/** Stable across proposals recomputed from the same speech, so a choice survives a re-render. */
export const cutKey = (cut: RoughCut): string => `${cut.reason}:${cut.span.start}-${cut.span.end}`

export const isOn = (cut: RoughCut, flipped: ReadonlySet<string>, offKinds: readonly RoughReason[] = []): boolean =>
  offKinds.includes(cut.reason) === flipped.has(cutKey(cut))

export const chosenCuts = (cuts: readonly RoughCut[], flipped: ReadonlySet<string>, offKinds: readonly RoughReason[] = []): RoughCut[] =>
  cuts.filter((cut) => isOn(cut, flipped, offKinds))

/** A new set with the cut switched, or switched back. */
export function toggleCut(flipped: ReadonlySet<string>, cut: RoughCut): ReadonlySet<string> {
  const key = cutKey(cut)
  return flipped.has(key) ? new Set([...flipped].filter((k) => k !== key)) : new Set([...flipped, key])
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** What the user did with each proposed cut, for «Sgrossa» to learn from (spec M8). */
export const roughVerdicts = (cuts: readonly RoughCut[], flipped: ReadonlySet<string>, offKinds: readonly RoughReason[] = []): RoughVerdict[] =>
  cuts.map((cut) => ({ reason: cut.reason, seconds: round3(cut.span.end - cut.span.start), accepted: isOn(cut, flipped, offKinds) }))
