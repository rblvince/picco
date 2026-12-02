import { describe, expect, it } from 'vitest'
import { DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL, geminiCaptionGenerator, type GeminiFetch } from '../src/infra/gemini-captions.ts'

const option = (hook: string) => ({ hook, question: 'Voi che avreste fatto?', hashtags: ['twitch', 'clip'] })
const options = [option('Uno'), option('Due'), option('Tre')]

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const answer = (text: string) => reply({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })

interface Sent {
  readonly url: string
  readonly init: RequestInit
}

function fakeFetch(response: Response): { fetch: GeminiFetch; sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    fetch: async (url, init) => {
      sent.push({ url, init })
      return response
    },
  }
}

describe('geminiCaptionGenerator', () => {
  it('asks Gemini for three structured captions with the key in a header, never in the URL', async () => {
    const { fetch, sent } = fakeFetch(answer(JSON.stringify({ options })))

    const result = await geminiCaptionGenerator({ apiKey: 'secret-key', fetch })('la trascrizione')

    expect(result).toEqual(options)
    expect(sent[0]!.url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`)
    expect(sent[0]!.url).not.toContain('secret-key')
    expect((sent[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key')
    const body = JSON.parse(String(sent[0]!.init.body))
    expect(body.contents[0].parts[0].text).toBe('la trascrizione')
    expect(body.generationConfig.responseMimeType).toBe('application/json')
    expect(body.generationConfig.responseJsonSchema.properties.options).toBeDefined()
    expect(body.systemInstruction.parts[0].text).toContain('TikTok')
  })

  it('uses the configured model', async () => {
    const { fetch, sent } = fakeFetch(answer(JSON.stringify({ options })))
    await geminiCaptionGenerator({ apiKey: 'k', model: 'gemini-x-flash', fetch })('p')
    expect(sent[0]!.url).toContain('/models/gemini-x-flash:generateContent')
  })

  it('explains a rejected key without echoing the response', async () => {
    const { fetch } = fakeFetch(reply({ error: { message: 'API key not valid: secret-key' } }, 403))
    const error = await geminiCaptionGenerator({ apiKey: 'secret-key', fetch })('p').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 502, message: expect.stringContaining('GEMINI_API_KEY') })
    expect(String((error as Error).message)).not.toContain('secret-key')
  })

  it('does not blame the key for a request Gemini refuses for other reasons', async () => {
    const { fetch } = fakeFetch(reply({ error: { message: 'FAILED_PRECONDITION' } }, 400))
    const error = await geminiCaptionGenerator({ apiKey: 'k', fetch })('p').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 502 })
    expect(String((error as Error).message)).not.toContain('chiave')
  })

  it('reports the free-tier limit as a retry-later', async () => {
    const { fetch } = fakeFetch(reply({ error: { message: 'quota' } }, 429))
    await expect(geminiCaptionGenerator({ apiKey: 'k', fetch })('p')).rejects.toMatchObject({ status: 429 })
  })

  it('fails clearly on a blocked or malformed answer', async () => {
    const blocked = fakeFetch(reply({ promptFeedback: { blockReason: 'SAFETY' } }))
    await expect(geminiCaptionGenerator({ apiKey: 'k', fetch: blocked.fetch })('p')).rejects.toMatchObject({ status: 502, message: expect.stringContaining('rifiutato') })
    const malformed = fakeFetch(answer('{"options": []}'))
    await expect(geminiCaptionGenerator({ apiKey: 'k', fetch: malformed.fetch })('p')).rejects.toMatchObject({ status: 502, message: expect.stringContaining('formato') })
  })

  it('falls back to the lighter model when the main one is overloaded', async () => {
    const sent: string[] = []
    const fetch: GeminiFetch = async (url) => {
      sent.push(url)
      return sent.length === 1 ? reply({ error: { message: 'overloaded' } }, 503) : answer(JSON.stringify({ options }))
    }
    expect(await geminiCaptionGenerator({ apiKey: 'k', fetch })('p')).toEqual(options)
    expect(sent[1]).toContain(`/models/${FALLBACK_GEMINI_MODEL}:generateContent`)
  })

  it('turns a network failure into a readable error', async () => {
    const fetch: GeminiFetch = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(geminiCaptionGenerator({ apiKey: 'k', fetch })('p')).rejects.toMatchObject({ status: 502 })
  })
})
