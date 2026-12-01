/** A stretch of time in seconds; `end` is exclusive. */
export interface Span {
  readonly start: number
  readonly end: number
}

/** Kept pieces shorter than this are dropped: a few frames between two cuts only look like a glitch. */
export const MIN_KEPT_SECONDS = 0.1

const byStart = (a: Span, b: Span): number => a.start - b.start

/** Cuts sorted, with overlapping ones merged. */
function merged(cuts: readonly Span[]): Span[] {
  return [...cuts].sort(byStart).reduce<Span[]>((merged, cut) => {
    const last = merged.at(-1)
    if (last && cut.start <= last.end) return [...merged.slice(0, -1), { start: last.start, end: Math.max(last.end, cut.end) }]
    return [...merged, cut]
  }, [])
}

/** Cuts clamped to the range, sorted, with overlapping ones merged. */
function mergedCuts(start: number, end: number, cuts: readonly Span[]): Span[] {
  const clamped = cuts
    .map((cut) => ({ start: Math.max(cut.start, start), end: Math.min(cut.end, end) }))
    .filter((cut) => cut.end > cut.start)
  return merged(clamped)
}

/** True when the cut removes something from [start, end]. */
export const cutTouches = (cut: Span, start: number, end: number): boolean => cut.end > start && cut.start < end

/** Cuts shorter than this are a stray click, not an edit. */
export const MIN_CUT_SECONDS = 0.2

/**
 * The cuts plus a new one (drawn in either direction, clipped to the range), sorted and merged.
 * Cuts outside the current range are kept: widening the range back brings them into play again.
 */
export function addCut(cuts: readonly Span[], cut: Span, start: number, end: number): Span[] {
  const drawn = { start: Math.max(Math.min(cut.start, cut.end), start), end: Math.min(Math.max(cut.start, cut.end), end) }
  if (drawn.end - drawn.start < MIN_CUT_SECONDS) return merged(cuts)
  return merged([...cuts, drawn])
}

/** The parts of [start, end] that survive the cuts, in order. */
export function keptSpans(start: number, end: number, cuts: readonly Span[]): Span[] {
  const merged = mergedCuts(start, end, cuts)
  const edges = [start, ...merged.flatMap((cut) => [cut.start, cut.end]), end]
  const spans: Span[] = []
  for (let i = 0; i < edges.length; i += 2) spans.push({ start: edges[i] as number, end: edges[i + 1] as number })
  return spans.filter((span) => span.end - span.start >= MIN_KEPT_SECONDS)
}

export const spansDuration = (spans: readonly Span[]): number => spans.reduce((sum, span) => sum + span.end - span.start, 0)

/** Where each span begins on the edited timeline. */
export function spanOffsets(spans: readonly Span[]): number[] {
  return spans.map((_, index) => spansDuration(spans.slice(0, index)))
}

/** Seconds from the start of the edited clip, or null when the moment was cut or lies outside. */
export function toOutputTime(at: number, spans: readonly Span[]): number | null {
  const offsets = spanOffsets(spans)
  const index = spans.findIndex((span) => at >= span.start && at < span.end)
  if (index < 0) return null
  return (offsets[index] as number) + at - (spans[index] as Span).start
}

/** The same spans moved by `delta` seconds: VOD time to source time and back. */
export const shiftSpans = (spans: readonly Span[], delta: number): Span[] =>
  spans.map((span) => ({ start: span.start + delta, end: span.end + delta }))
