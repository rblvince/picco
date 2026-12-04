import { describe, expect, it } from 'vitest'
import { chatFeatures, contextFeatures, mediaFeatures, speechFeatures } from '../src/core/taste/features.ts'
import type { Bucket, ChatMessage } from '../src/core/types.ts'

const bucket = (start: number, messages: number): Bucket => ({ start, messages, uniqueUsers: messages, hype: 0 })
const msg = (offsetSeconds: number, text: string, userId = `u${offsetSeconds}`): ChatMessage => ({ offsetSeconds, userId, text })
const word = (text: string, start: number, end: number) => ({ text, start, end })

const CLIP = { start: 100, end: 120, peakAt: 110, score: 42 }

describe('chatFeatures', () => {
  const buckets = [bucket(0, 2), bucket(95, 2), bucket(100, 4), bucket(105, 20), bucket(110, 6), bucket(115, 2), bucket(200, 2)]

  it('measures the chat inside the clip window only', () => {
    const messages = [
      msg(50, 'ciao'),
      msg(101, 'KEKW'),
      msg(102, 'kekw', 'a'),
      msg(103, 'KEKW', 'a'),
      msg(104, 'ahahahah'),
      msg(105, 'NON CI CREDO'),
      msg(106, 'bel colpo'),
      msg(130, 'dopo'),
    ]
    const features = chatFeatures(CLIP, buckets, messages)

    expect(features.score).toBe(42)
    expect(features.messagesPerSecond).toBeCloseTo(6 / 20)
    expect(features.uniqueChatters).toBe(5)
    // KEKW ×3 and the laugh: 4 of 6.
    expect(features.laughShare).toBeCloseTo(4 / 6)
    expect(features.topReactionShare).toBeCloseTo(3 / 6)
    // KEKW ×2 and NON CI CREDO; "kekw" and the laugh have no capitals.
    expect(features.capsShare).toBeCloseTo(3 / 6)
  })

  it('compares the busiest bucket in the clip with the median of the run', () => {
    // Run median of messages = 2; the busiest bucket in the clip has 20.
    expect(chatFeatures(CLIP, buckets, []).peakSharpness).toBe(10)
  })

  it('reports zeros, not NaN, when nobody wrote during the clip', () => {
    const features = chatFeatures(CLIP, [], [])

    expect(features).toEqual({
      score: 42,
      peakSharpness: 0,
      messagesPerSecond: 0,
      uniqueChatters: 0,
      laughShare: 0,
      topReactionShare: 0,
      capsShare: 0,
    })
  })
})

describe('speechFeatures', () => {
  it('measures pace, silence and talk just before the peak', () => {
    const words = [word('allora', 1, 2), word('guarda', 2, 3), word('qui', 7, 8), word('oddio', 8.5, 9)]
    const features = speechFeatures(words, { duration: 10, peakAt: 9 })

    expect(features.wordsPerSecond).toBeCloseTo(0.4)
    // Speech covers 1–3, 7–8, 8.5–9: 3.5 s of 10.
    expect(features.silenceShare).toBeCloseTo(0.65)
    expect(features.longestSilence).toBeCloseTo(4)
    // Words starting in [6, 9): "qui" and "oddio".
    expect(features.wordsBeforePeak).toBe(2)
  })

  it('counts the gap at the end of the clip as silence', () => {
    expect(speechFeatures([word('ehi', 0, 1)], { duration: 10, peakAt: 5 }).longestSilence).toBe(9)
  })

  it('treats an empty transcript as all silence', () => {
    expect(speechFeatures([], { duration: 20, peakAt: 10 })).toEqual({
      wordsPerSecond: 0,
      silenceShare: 1,
      longestSilence: 20,
      wordsBeforePeak: 0,
    })
  })
})

describe('mediaFeatures', () => {
  it('gives null rather than NaN for a malformed loudness number', () => {
    const media = mediaFeatures('Summary:\n    I:   . LUFS\n    LRA:   1.2.3 LU', 10)

    expect(media.integratedLufs).toBeNull()
    expect(media.loudnessRange).toBeNull()
  })

  const stderr = [
    '[Parsed_ebur128_0 @ 0x1] t: 0.1  TARGET:-23 LUFS    M:-120.7 S:-120.7     I: -70.0 LUFS       LRA:   0.0 LU',
    '[blackdetect @ 0x2] black_start:0 black_end:1.5 black_duration:1.5',
    '[blackdetect @ 0x2] black_start:9 black_end:9.5 black_duration:0.5',
    '[Parsed_showinfo_2 @ 0x3] config in time_base: 1/15360, frame_rate: 60/1',
    '[Parsed_showinfo_2 @ 0x3] n:   0 pts:  15360 pts_time:1       duration:256',
    '[Parsed_showinfo_2 @ 0x3] n:   1 pts:  76800 pts_time:5       duration:256',
    '[Parsed_ebur128_0 @ 0x1] Summary:',
    '  Integrated loudness:',
    '    I:         -18.8 LUFS',
    '  Loudness range:',
    '    LRA:         9.2 LU',
  ].join('\n')

  it('reads loudness, black frames and scene changes from one ffmpeg pass', () => {
    expect(mediaFeatures(stderr, 20)).toEqual({ integratedLufs: -18.8, loudnessRange: 9.2, blackShare: 0.1, sceneChangesPerMinute: 6 })
  })

  it('leaves loudness unknown when ffmpeg printed no summary', () => {
    expect(mediaFeatures('', 20)).toEqual({ integratedLufs: null, loudnessRange: null, blackShare: 0, sceneChangesPerMinute: 0 })
  })
})

describe('contextFeatures', () => {
  it('places the clip in the VOD and the peak in the clip', () => {
    expect(contextFeatures(CLIP, { vodDuration: 400, streamer: 'Marco' })).toEqual({
      streamer: 'Marco',
      duration: 20,
      peakOffset: 0.5,
      vodPosition: 0.25,
    })
  })
})
