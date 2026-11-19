export interface ChartBucket {
  readonly start: number
  readonly uniqueUsers: number
  readonly hype: number
}

export interface ChartSize {
  readonly width: number
  readonly height: number
}

const n = (value: number): string => String(Math.round(value * 100) / 100)

/** Same activity signal the peak detector uses: distinct chatters plus distinct hype senders. */
export const activity = (bucket: ChartBucket): number => bucket.uniqueUsers + bucket.hype

/** Closed SVG area path of chat activity over the VOD timeline. */
export function activityPath(
  buckets: readonly ChartBucket[],
  bucketSeconds: number,
  durationSeconds: number,
  { width, height }: ChartSize,
): string {
  const last = buckets.at(-1)
  if (!last || durationSeconds <= 0) return ''
  const max = Math.max(1, ...buckets.map(activity))
  const x = (seconds: number): number => (Math.min(seconds, durationSeconds) / durationSeconds) * width
  const y = (value: number): number => height - (value / max) * height
  const points = buckets.map((b) => `L${n(x(b.start))},${n(y(activity(b)))}`)
  const endX = n(x(last.start + bucketSeconds))
  return `M0,${n(height)}${points.join('')}L${endX},${n(y(activity(last)))}L${endX},${n(height)}Z`
}

export function clipBand(clip: { readonly start: number; readonly end: number }, durationSeconds: number, width: number) {
  const scale = durationSeconds > 0 ? width / durationSeconds : 0
  return { x: clip.start * scale, width: (clip.end - clip.start) * scale }
}
