import { describe, expect, it } from 'vitest'
import { PUBLISH_LABELS, isPublishActive } from '../../web/src/lib/publish.ts'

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
})
