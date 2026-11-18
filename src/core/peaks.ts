import { isHypeMessage } from './signals.ts'
import type { Bucket, ChatMessage, Peak } from './types.ts'

interface BucketizeOptions {
  readonly bucketSeconds: number
  readonly durationSeconds: number
}

export interface PeakOptions {
  readonly bucketSeconds: number
  /** Width of the rolling window used to estimate "normal" chat activity. */
  readonly baselineWindowSeconds?: number
  /** How many times above the baseline a bucket must be to count as hot. */
  readonly minRatio?: number
  readonly minMessages?: number
  readonly minUniqueUsers?: number
  /** Weight of distinct hype senders relative to distinct chatters. */
  readonly hypeWeight?: number
  /** Quiet buckets allowed inside a single peak before it is split. */
  readonly maxGapBuckets?: number
}

const DEFAULTS = {
  baselineWindowSeconds: 300,
  minRatio: 2.5,
  minMessages: 10,
  minUniqueUsers: 5,
  hypeWeight: 1,
  maxGapBuckets: 1,
} as const

const MIN_BASELINE = 1

export function bucketize(messages: readonly ChatMessage[], options: BucketizeOptions): Bucket[] {
  const { bucketSeconds, durationSeconds } = options
  if (!(bucketSeconds > 0)) {
    throw new Error(`bucketSeconds must be positive, got ${bucketSeconds}`)
  }

  const count = Math.max(0, Math.ceil(durationSeconds / bucketSeconds))
  const inRange = messages.filter((m) => m.offsetSeconds >= 0 && m.offsetSeconds < durationSeconds)
  const grouped = Map.groupBy(inRange, (m) => Math.floor(m.offsetSeconds / bucketSeconds))

  return Array.from({ length: count }, (_, index) => {
    const bucketMessages = grouped.get(index) ?? []
    const users = new Set(bucketMessages.map((m) => m.userId))
    const hypeUsers = new Set(bucketMessages.filter((m) => isHypeMessage(m.text)).map((m) => m.userId))
    return {
      start: index * bucketSeconds,
      messages: bucketMessages.length,
      uniqueUsers: users.size,
      hype: hypeUsers.size,
    }
  })
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

/** Rolling median: robust to the very bursts we are looking for. */
function rollingBaseline(activity: readonly number[], halfWindow: number): number[] {
  return activity.map((_, i) =>
    Math.max(MIN_BASELINE, median(activity.slice(Math.max(0, i - halfWindow), i + halfWindow + 1))),
  )
}

interface HotRun {
  readonly first: number
  readonly last: number
}

function groupHotBuckets(hot: readonly boolean[], maxGap: number): HotRun[] {
  return hot.reduce<HotRun[]>((runs, isHot, index) => {
    if (!isHot) return runs
    const previous = runs.at(-1)
    if (previous && index - previous.last - 1 <= maxGap) {
      return [...runs.slice(0, -1), { first: previous.first, last: index }]
    }
    return [...runs, { first: index, last: index }]
  }, [])
}

export function detectPeaks(buckets: readonly Bucket[], options: PeakOptions): Peak[] {
  const opts = { ...DEFAULTS, ...options }
  const activity = buckets.map((b) => b.uniqueUsers + opts.hypeWeight * b.hype)
  const halfWindow = Math.max(1, Math.round(opts.baselineWindowSeconds / opts.bucketSeconds / 2))
  const baseline = rollingBaseline(activity, halfWindow)

  const hot = buckets.map(
    (b, i) =>
      b.messages >= opts.minMessages &&
      b.uniqueUsers >= opts.minUniqueUsers &&
      activity[i]! >= opts.minRatio * baseline[i]!,
  )

  return groupHotBuckets(hot, opts.maxGapBuckets).map(({ first, last }) => {
    const indices = Array.from({ length: last - first + 1 }, (_, k) => first + k)
    const strongest = indices.reduce((best, i) => (activity[i]! > activity[best]! ? i : best), first)
    const score = indices.reduce((sum, i) => sum + Math.max(0, activity[i]! - baseline[i]!), 0)
    return {
      start: buckets[first]!.start,
      end: buckets[last]!.start + opts.bucketSeconds,
      peakAt: buckets[strongest]!.start + opts.bucketSeconds / 2,
      score: Math.round(score * 100) / 100,
    }
  })
}
