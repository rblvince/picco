import type { RunClip } from './api.ts'

/** Debounce for preview requests while the webcam box is being dragged. */
export const PREVIEW_DELAY_MS = 350

/** Seconds into the horizontal source where the chat peaked: the most telling frame for a preview. */
export function previewAt(clip: Pick<RunClip, 'peakAt' | 'sourceStart' | 'sourceEnd'>): number {
  const length = Math.max(0, clip.sourceEnd - clip.sourceStart)
  return Math.min(length, Math.max(0, clip.peakAt - clip.sourceStart))
}
