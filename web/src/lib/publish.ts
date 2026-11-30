import type { PublishState } from '../../../src/server/publisher.ts'

export const PUBLISH_LABELS: Record<PublishState, string> = {
  uploading: 'Caricamento su TikTok…',
  processing: 'TikTok sta elaborando il video…',
  inbox: 'Bozza pronta: apri le notifiche della app TikTok per pubblicarla',
  failed: 'Invio non riuscito',
}

export const isPublishActive = (state: PublishState): boolean => state === 'uploading' || state === 'processing'
