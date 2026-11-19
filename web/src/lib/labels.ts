import type { ClipStatus } from './api.ts'

export type LayoutKind = 'blur' | 'crop' | 'facecam' | 'none'

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  blur: 'Sfondo sfocato',
  crop: 'Ritaglio centrale',
  facecam: 'Facecam + gioco',
  none: 'Orizzontale 16:9',
}

export const STATUS_LABELS: Record<ClipStatus, string> = {
  pending: 'Da rivedere',
  approved: 'Approvata',
  rejected: 'Scartata',
}

/** Mirrors MIN_CLIP_SECONDS on the server (src/server/render.ts). */
export const MIN_CLIP_SECONDS = 5
