import type { RejectReason } from '../../../src/core/reject-reasons.ts'
import type { ClipStatus, LayoutInput } from './api.ts'
import type { Region } from './region.ts'

export type LayoutKind = LayoutInput['kind']

/** Picker order: the plain 9:16 layouts, those with the webcam, then horizontal. */
export const LAYOUT_KINDS: readonly LayoutKind[] = ['blur', 'blurzoom', 'crop', 'zoom', 'facecam', 'pip', 'reaction', 'none']

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  blur: 'Sfondo sfocato',
  blurzoom: 'Sfocato + zoom',
  crop: 'Ritaglio centrale',
  zoom: 'Zoom lento',
  facecam: 'Facecam + gioco',
  pip: 'Facecam in angolo',
  reaction: 'Reazione',
  none: 'Orizzontale 16:9',
}

export const LAYOUT_HINTS: Record<LayoutKind, string> = {
  blur: 'Tutto il fotogramma, bande sfocate sopra e sotto.',
  blurzoom: 'Fotogramma più grande, bande sfocate sottili.',
  crop: 'Striscia centrale a schermo pieno.',
  zoom: 'Ritaglio centrale che si avvicina piano: movimento anche nelle scene ferme.',
  facecam: 'Webcam sopra, gioco sotto.',
  pip: 'Gioco a schermo pieno, webcam incorniciata in alto.',
  reaction: 'Webcam grande, striscia di gioco sotto: per le reazioni.',
  none: 'Clip originale, senza sottotitoli.',
}

type CamKind = Extract<LayoutInput, { readonly cam: Region }>['kind']
const CAM_KINDS: ReadonlySet<LayoutKind> = new Set<CamKind>(['facecam', 'pip', 'reaction'])

export const usesCam = (kind: LayoutKind): kind is CamKind => CAM_KINDS.has(kind)

/** The request body for a layout: the webcam region travels only with the layouts that use it. */
export function layoutInput(kind: LayoutKind, cam: Region): LayoutInput {
  if (usesCam(kind)) return { kind, cam }
  return { kind } as LayoutInput
}

export const STATUS_LABELS: Record<ClipStatus, string> = {
  pending: 'Da rivedere',
  approved: 'Approvata',
  rejected: 'Scartata',
}

/** Mirrors MIN_CLIP_SECONDS on the server (src/server/render.ts). */
export const MIN_CLIP_SECONDS = 5

export const REJECT_REASON_LABELS: Record<RejectReason, string> = {
  'nothing-happens': 'Non succede niente',
  'missing-context': 'Manca il contesto',
  'weak-audio': 'Audio debole',
  duplicate: 'Doppione',
  'off-topic': 'Fuori tema',
  'bad-video': 'Video rovinato',
  other: 'Altro',
}
