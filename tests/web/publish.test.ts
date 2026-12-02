import { describe, expect, it } from 'vitest'
import { PUBLISH_LABELS, downloadName, isPublishActive } from '../../web/src/lib/publish.ts'

describe('publish helpers', () => {
  it('treats upload and processing as active', () => {
    expect(isPublishActive('uploading')).toBe(true)
    expect(isPublishActive('processing')).toBe(true)
    expect(isPublishActive('inbox')).toBe(false)
    expect(isPublishActive('failed')).toBe(false)
  })

  it('labels every state in Italian', () => {
    expect(PUBLISH_LABELS.inbox).toMatch(/bozz|inbox/i)
    expect(Object.keys(PUBLISH_LABELS).sort()).toEqual(['failed', 'inbox', 'processing', 'uploading'])
  })

  it('names the downloaded video after the streamer and the clip rank', () => {
    expect(downloadName('Pirata_Mario', 3)).toBe('picco-pirata-mario-clip-3.mp4')
  })

  it('keeps the download name safe for any streamer name', () => {
    expect(downloadName('  ../Èvil  Name!! ', 12)).toBe('picco-evil-name-clip-12.mp4')
    expect(downloadName(null, 1)).toBe('picco-clip-1.mp4')
    expect(downloadName('★★★', 2)).toBe('picco-clip-2.mp4')
  })
})
