import { describe, expect, it } from 'vitest'
import { isHypeMessage } from '../src/core/signals.ts'

describe('isHypeMessage', () => {
  it.each(['KEKW', 'lol that was insane LUL', 'POGGERS', 'OMEGALUL', 'clip it!!', 'CLIP THAT', 'ahahahah', 'LMAO', 'W'])(
    'flags hype message %s',
    (text) => {
      expect(isHypeMessage(text)).toBe(true)
    },
  )

  it.each(['hello chat', 'what game is this', 'pogo stick', 'eclipse', ''])('ignores normal message %s', (text) => {
    expect(isHypeMessage(text)).toBe(false)
  })
})
