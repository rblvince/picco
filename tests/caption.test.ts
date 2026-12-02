import { describe, expect, it } from 'vitest'
import { buildCaption, MAX_CAPTION_LENGTH } from '../src/core/caption.ts'

describe('buildCaption', () => {
  it('credits the streamer with their Twitch channel and hashtags', () => {
    const caption = buildCaption({ streamer: 'DarioMoccia' })
    expect(caption).toContain('dariomoccia')
    expect(caption).toContain('twitch.tv/dariomoccia')
    expect(caption).toMatch(/#dariomoccia\b/)
    expect(caption).toMatch(/#twitchitalia\b/)
  })

  it('falls back to a neutral caption when the streamer is unknown', () => {
    const caption = buildCaption({ streamer: null })
    expect(caption).not.toContain('twitch.tv/')
    expect(caption).toMatch(/#twitchitalia\b/)
    expect(caption).not.toMatch(/#null|undefined/)
  })

  it('keeps only valid characters in the streamer hashtag and link', () => {
    const caption = buildCaption({ streamer: 'Nanni<script> 99' })
    expect(caption).not.toContain('<script>')
    expect(caption).toMatch(/#nanniscript99\b/)
    expect(caption).toContain('twitch.tv/nanniscript99')
  })

  it('treats a blank streamer as unknown', () => {
    expect(buildCaption({ streamer: '   ' })).not.toContain('twitch.tv/')
  })

  it('stays within the TikTok caption limit', () => {
    expect(buildCaption({ streamer: 'x'.repeat(5000) }).length).toBeLessThanOrEqual(MAX_CAPTION_LENGTH)
  })
})
