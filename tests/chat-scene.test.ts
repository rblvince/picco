import { describe, expect, it } from 'vitest'
import { chatCards, MAX_CARDS } from '../src/core/chat-scene.ts'

describe('chatCards', () => {
  it('groups repeated messages with their count, keeping the first spelling', () => {
    const cards = chatCards(['NOOO', 'nooooo', 'NOOO!', 'clip it', 'CLIP IT'])
    expect(cards).toEqual([
      { text: 'NOOO', count: 3 },
      { text: 'clip it', count: 2 },
    ])
  })

  it('drops mentions, links, commands, insults and messages too long to read', () => {
    const cards = chatCards([
      '@mario guarda',
      'twitch.tv/qualcuno',
      '!prime',
      'sei uno stronzo',
      'questo messaggio è decisamente troppo lungo per una card',
      'PAZZESCO',
    ])
    expect(cards).toEqual([{ text: 'PAZZESCO', count: 1 }])
  })

  it('strips emoji and keeps only readable text', () => {
    expect(chatCards(['🔥🔥', 'wow 🔥'])).toEqual([{ text: 'wow', count: 1 }])
  })

  it('keeps the most repeated messages, in the order the chat wrote them', () => {
    const messages = ['a1', 'b2', 'b2', 'c3', 'c3', 'c3', 'd4', 'd4', 'e5', 'e5', 'f6', 'f6', 'f6', 'f6']
    const cards = chatCards(messages)
    expect(cards).toHaveLength(MAX_CARDS)
    expect(cards.map((card) => card.text)).toEqual(['b2', 'c3', 'd4', 'e5', 'f6'])
  })

  it('counts every spelling of a laugh as one reaction', () => {
    expect(chatCards(['Ahahahaha', 'ahahahahah', 'HAHAHAHAHAHA', 'hehe'])).toEqual([{ text: 'Ahahahaha', count: 4 }])
  })

  it('is empty for a silent chat', () => {
    expect(chatCards([])).toEqual([])
  })
})
