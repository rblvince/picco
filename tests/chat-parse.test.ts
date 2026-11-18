import { describe, expect, it } from 'vitest'
import { parseTwitchDownloaderChat } from '../src/core/chat-parse.ts'

const sample = {
  streamer: { name: 'SomeStreamer', id: 123 },
  video: { id: '2001', title: 'Big stream', start: 0, end: 7200, length: 7200 },
  comments: [
    {
      _id: 'c1',
      content_offset_seconds: 12.5,
      commenter: { _id: 'u1', name: 'viewer1', display_name: 'Viewer1' },
      message: { body: 'KEKW', fragments: [] },
    },
    {
      _id: 'c2',
      content_offset_seconds: 3,
      commenter: { _id: 'u2', name: 'viewer2', display_name: 'Viewer2' },
      message: { body: 'hello' },
    },
  ],
}

describe('parseTwitchDownloaderChat', () => {
  it('extracts messages sorted by offset with streamer and duration', () => {
    const log = parseTwitchDownloaderChat(sample)

    expect(log.streamer).toBe('SomeStreamer')
    expect(log.durationSeconds).toBe(7200)
    expect(log.messages).toEqual([
      { offsetSeconds: 3, userId: 'u2', text: 'hello' },
      { offsetSeconds: 12.5, userId: 'u1', text: 'KEKW' },
    ])
  })

  it('falls back to the last message offset when the video length is missing', () => {
    const { video: _video, ...withoutVideo } = sample

    const log = parseTwitchDownloaderChat(withoutVideo)

    expect(log.durationSeconds).toBe(13)
    expect(log.streamer).toBe('SomeStreamer')
  })

  it('skips malformed comments instead of failing the whole log', () => {
    const log = parseTwitchDownloaderChat({
      ...sample,
      comments: [...sample.comments, { _id: 'bad' }, null],
    })

    expect(log.messages).toHaveLength(2)
  })

  it('throws a clear error when the file is not a chat export', () => {
    expect(() => parseTwitchDownloaderChat({ foo: 1 })).toThrow(/chat export/i)
    expect(() => parseTwitchDownloaderChat('nope')).toThrow(/chat export/i)
  })
})
