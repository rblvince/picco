import { selectClips, type ClipOptions } from './clips.ts'
import { bucketize, detectPeaks, type PeakOptions } from './peaks.ts'
import type { Bucket, ChatLog, Clip, Peak } from './types.ts'

export interface AnalyzeOptions {
  readonly bucketSeconds?: number
  readonly peaks?: Omit<PeakOptions, 'bucketSeconds'>
  readonly clips?: Omit<ClipOptions, 'durationSeconds'>
}

export interface Analysis {
  readonly bucketSeconds: number
  readonly buckets: readonly Bucket[]
  readonly peaks: readonly Peak[]
  readonly clips: readonly Clip[]
}

const DEFAULT_BUCKET_SECONDS = 5

export function analyzeChat(log: ChatLog, options: AnalyzeOptions = {}): Analysis {
  const bucketSeconds = options.bucketSeconds ?? DEFAULT_BUCKET_SECONDS
  const buckets = bucketize(log.messages, { bucketSeconds, durationSeconds: log.durationSeconds })
  const peaks = detectPeaks(buckets, { ...options.peaks, bucketSeconds })
  const clips = selectClips(peaks, { ...options.clips, durationSeconds: log.durationSeconds })
  return { bucketSeconds, buckets, peaks, clips }
}
