/** Which of the «Sgrossa» proposal's cuts the user keeps (spec M3): all of them unless turned off. */
import type { RoughCut, RoughReason } from '../../../../src/core/edl/rough.ts'

export const ROUGH_LABELS: Readonly<Record<RoughReason, string>> = {
  head: 'Attacco',
  tail: 'Coda',
  pause: 'Pausa',
  filler: 'Intercalare',
}

/** Stable across proposals recomputed from the same speech, so a choice survives a re-render. */
export const cutKey = (cut: RoughCut): string => `${cut.reason}:${cut.span.start}-${cut.span.end}`

export const chosenCuts = (cuts: readonly RoughCut[], skipped: ReadonlySet<string>): RoughCut[] =>
  cuts.filter((cut) => !skipped.has(cutKey(cut)))

/** A new set with the cut turned off, or back on. */
export function toggleCut(skipped: ReadonlySet<string>, cut: RoughCut): ReadonlySet<string> {
  const key = cutKey(cut)
  return skipped.has(key) ? new Set([...skipped].filter((k) => k !== key)) : new Set([...skipped, key])
}
