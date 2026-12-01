import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { captionDraftsSchema } from '../core/caption-draft.ts'
import { HttpError } from '../server/errors.ts'
import type { CaptionGenerator } from '../server/caption-writer.ts'

export const CAPTION_MODEL = 'claude-opus-5-5'
/** Three short captions: adaptive thinking at low effort leaves ample room. */
const MAX_TOKENS = 8000
/** The panel waits on this call: fail fast instead of hanging on the SDK's long default timeout. */
const TIMEOUT_MS = 30_000

const SYSTEM = [
  'Sei un social media editor italiano esperto di TikTok e clip di streamer Twitch.',
  'Scrivi didascalie brevi, naturali, in italiano colloquiale, che spingono a commentare.',
  'Non inventare fatti che la trascrizione o la chat non suggeriscono.',
].join(' ')

type ParseParams = Parameters<Anthropic['messages']['parse']>[0]

/** The one SDK call this module makes; injected so tests never reach the API. */
export type CaptionParse = (params: ParseParams) => Promise<{
  readonly stop_reason: string | null
  readonly parsed_output: z.infer<typeof captionDraftsSchema> | null
}>

/** Typed SDK errors → messages for the panel. The SDK message is never echoed: it may quote the key. */
function toHttpError(error: unknown): unknown {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new HttpError(502, 'Claude ha rifiutato la chiave: controlla ANTHROPIC_API_KEY in .env')
  }
  if (error instanceof Anthropic.RateLimitError) return new HttpError(429, 'Troppe richieste a Claude: riprova tra poco')
  if (error instanceof Anthropic.APIError) {
    return new HttpError(502, `Claude non ha risposto (errore ${error.status ?? 'di rete'}): riprova`)
  }
  return error
}

export function claudeCaptionGenerator(parse: CaptionParse): CaptionGenerator {
  return async (prompt) => {
    let response: Awaited<ReturnType<CaptionParse>>
    try {
      response = await parse({
        model: CAPTION_MODEL,
        max_tokens: MAX_TOKENS,
        system: SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low', format: zodOutputFormat(captionDraftsSchema) },
      })
    } catch (error: unknown) {
      throw toHttpError(error)
    }
    if (response.stop_reason === 'refusal') throw new HttpError(502, 'Claude ha rifiutato di scrivere la didascalia per questa clip')
    if (!response.parsed_output) throw new HttpError(502, 'Claude ha risposto in un formato inatteso: riprova')
    return response.parsed_output.options
  }
}

/** Production wiring: the real client, reading the key passed in (never logged). */
export function anthropicParse(apiKey: string): CaptionParse {
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 1 })
  return (params) => client.messages.parse(params)
}
