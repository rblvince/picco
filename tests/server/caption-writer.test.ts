import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptionDraft } from '../../src/core/caption-draft.ts'
import { createCaptionWriter } from '../../src/server/caption-writer.ts'
import { getRun } from '../../src/server/runs.ts'
import { makeRun } from './helpers.ts'

const draft = (hook: string): CaptionDraft => ({ hook, question: 'Voi che ne pensate?', hashtags: ['#gaming'] })

describe('caption writer', () => {
  let root: string
  let dir: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-captions-'))
    dir = await makeRun(root, 'run1')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('asks the generator with the clip transcript and chat, and returns three finished captions', async () => {
    const clip = (await getRun(root, 'run1')).clips[0]!
    const base = join(dir, (clip.sourceFile ?? '').replace(/\.mp4$/, ''))
    const at = (seconds: number): number => (clip.start - clip.sourceStart + seconds) * 1000
    await writeFile(
      `${base}.words.json`,
      JSON.stringify({
        transcription: [
          { offsets: { from: at(1), to: at(1.4) }, text: ' frase' },
          { offsets: { from: at(1.5), to: at(2) }, text: ' detta' },
        ],
      }),
    )
    const generate = vi.fn(async (_prompt: string) => [draft('Uno'), draft('Due'), draft('Tre')])
    const writer = createCaptionWriter({ outputRoot: root, generate })

    const captions = await writer.suggest('run1', clip.rank)

    expect(captions).toHaveLength(3)
    expect(captions[0]).toMatch(/^Uno\n/)
    expect(captions[0]).toContain('#twitchitalia')
    const prompt = generate.mock.calls[0]?.[0] ?? ''
    expect(prompt).toContain('frase detta')
    expect(prompt).toMatch(/<chat>\n- /)
  })

  it('still works before the clip was transcribed', async () => {
    const generate = vi.fn(async (_prompt: string) => [draft('a'), draft('b'), draft('c')])
    const writer = createCaptionWriter({ outputRoot: root, generate })
    await expect(writer.suggest('run1', 1)).resolves.toHaveLength(3)
    expect(generate.mock.calls[0]?.[0]).toMatch(/nessuna trascrizione/)
  })

  it('reports unknown clips as 404 without calling the generator', async () => {
    const generate = vi.fn(async (_prompt: string): Promise<CaptionDraft[]> => [])
    const writer = createCaptionWriter({ outputRoot: root, generate })
    await expect(writer.suggest('run1', 42)).rejects.toMatchObject({ status: 404 })
    expect(generate).not.toHaveBeenCalled()
  })
})
