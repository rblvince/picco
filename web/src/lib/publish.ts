import type { PublishState } from '../../../src/server/publisher.ts'

export const PUBLISH_LABELS: Record<PublishState, string> = {
  uploading: 'Caricamento su TikTok…',
  processing: 'TikTok sta elaborando il video…',
  inbox: 'Bozza pronta: apri le notifiche della app TikTok per pubblicarla',
  failed: 'Invio non riuscito',
}

export const isPublishActive = (state: PublishState): boolean => state === 'uploading' || state === 'processing'

const slug = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** A safe file name for the downloaded video, for uploading it by hand from the phone. */
export function downloadName(streamer: string | null, rank: number): string {
  const name = slug(streamer ?? '')
  return `picco-${name === '' ? '' : `${name}-`}clip-${Math.round(rank)}.mp4`
}
