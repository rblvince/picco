import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { CaptionDraft } from '../src/core/caption-draft.ts'
import { claudeCaptionGenerator, CAPTION_MODEL, type CaptionParse } from '../src/infra/claude-captions.ts'

const drafts: CaptionDraft[] = [1, 2, 3].map((n) => ({ hook: `h${n}`, question: 'q', hashtags: [] }))

describe('claudeCaptionGenerator', () => {
  it('asks Claude for structured drafts with the prompt as user message', async () => {
    const parse = vi.fn<CaptionParse>(async () => ({ stop_reason: 'end_turn', parsed_output: { options: drafts } }))
    const result = await claudeCaptionGenerator(parse)('PROMPT')

    expect(result).toEqual(drafts)
    const params = parse.mock.calls[0]?.[0]
    expect(params?.model).toBe(CAPTION_MODEL)
    expect(params?.messages).toEqual([{ role: 'user', content: 'PROMPT' }])
    expect(params?.output_config?.format).toBeDefined()
  })

  it('reports a refusal or an unparsable answer as a 502', async () => {
    const refused = claudeCaptionGenerator(async () => ({ stop_reason: 'refusal', parsed_output: null }))
    await expect(refused('p')).rejects.toMatchObject({ status: 502 })
    const empty = claudeCaptionGenerator(async () => ({ stop_reason: 'end_turn', parsed_output: null }))
    await expect(empty('p')).rejects.toMatchObject({ status: 502 })
  })

  it('maps API errors to clear messages without leaking the key', async () => {
    const auth = claudeCaptionGenerator(async () => {
      throw new Anthropic.AuthenticationError(401, undefined, 'invalid x-api-key sk-ant-secret', new Headers())
    })
    const error = await auth('p').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 502, message: expect.stringMatching(/ANTHROPIC_API_KEY/) })
    expect(String((error as Error).message)).not.toContain('sk-ant')

    const limited = claudeCaptionGenerator(async () => {
      throw new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers())
    })
    await expect(limited('p')).rejects.toMatchObject({ status: 429 })
  })
})
