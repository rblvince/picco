import { z } from 'zod'
import { CAPTION_SYSTEM, captionDraftsSchema } from '../core/caption-draft.ts'
import { HttpError } from '../server/errors.ts'
import type { CaptionGenerator } from '../server/caption-writer.ts'

/** Google's alias for the current Flash model, which has a free tier; override with PICCO_GEMINI_MODEL. */
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest'
/** Used when the main model is overloaded (503), which happens often on the free tier. */
export const FALLBACK_GEMINI_MODEL = 'gemini-flash-lite-latest'
const OVERLOADED = 503
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models'
/** The panel waits on this call: fail fast instead of hanging. */
const TIMEOUT_MS = 30_000

/** The one network call this module makes; injected so tests never reach the API. */
export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>

export interface GeminiOptions {
  readonly apiKey: string
  readonly model?: string
  readonly fetch?: GeminiFetch
}

const answerSchema = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional() }))
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
})

const RESPONSE_SCHEMA = z.toJSONSchema(captionDraftsSchema)

/** HTTP status → message for the panel. The response body is never echoed: it may quote the key. */
function statusError(status: number): HttpError {
  if (status === 401 || status === 403) {
    return new HttpError(502, 'Gemini ha rifiutato la chiave: controlla GEMINI_API_KEY in .env')
  }
  if (status === 400) {
    return new HttpError(502, 'Gemini ha rifiutato la richiesta (modello non disponibile o piano gratuito non attivo nella tua zona)')
  }
  if (status === 429) return new HttpError(429, 'Limite gratuito di Gemini raggiunto: riprova tra poco')
  return new HttpError(502, status === OVERLOADED ? "Gemini è sovraccarico in questo momento: riprova tra poco" : `Gemini non ha risposto (errore ${status}): riprova`)
}

async function send(fetcher: GeminiFetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetcher(url, init)
  } catch {
    throw new HttpError(502, 'Gemini non raggiungibile: controlla la connessione e riprova')
  }
}

function draftsOf(raw: unknown) {
  const answer = answerSchema.safeParse(raw)
  if (!answer.success) throw new HttpError(502, 'Gemini ha risposto in un formato inatteso: riprova')
  if (answer.data.promptFeedback?.blockReason) throw new HttpError(502, 'Gemini ha rifiutato di scrivere la didascalia per questa clip')
  const text = (answer.data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('')
  if (!text) throw new HttpError(502, 'Gemini ha rifiutato di scrivere la didascalia per questa clip')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new HttpError(502, 'Gemini ha risposto in un formato inatteso: riprova')
  }
  const drafts = captionDraftsSchema.safeParse(json)
  if (!drafts.success) throw new HttpError(502, 'Gemini ha risposto in un formato inatteso: riprova')
  return drafts.data.options
}

export function geminiCaptionGenerator({ apiKey, model = DEFAULT_GEMINI_MODEL, fetch: fetcher = fetch }: GeminiOptions): CaptionGenerator {
  const models = model === FALLBACK_GEMINI_MODEL ? [model] : [model, FALLBACK_GEMINI_MODEL]
  const ask = (name: string, prompt: string): Promise<Response> =>
    send(fetcher, `${API_ROOT}/${encodeURIComponent(name)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: CAPTION_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: RESPONSE_SCHEMA },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  return async (prompt) => {
    const first = await ask(models[0] as string, prompt)
    const response = first.status === OVERLOADED && models[1] ? await ask(models[1], prompt) : first
    if (!response.ok) throw statusError(response.status)
    return draftsOf(await response.json().catch(() => null))
  }
}
