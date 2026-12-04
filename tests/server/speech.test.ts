import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandResult } from '../../src/infra/process.ts'
import { clipSpeech, levelsArgs } from '../../src/server/speech.ts'
import { getRun, type RunClip } from '../../src/server/runs.ts'
import { makeRun, writeOutputs } from './helpers.ts'

const STEP = 0.05
/** astats print for a strip: '_' quiet, '.' talk, 'O' shout, one char per 50 ms. */
const levelsPrint = (pattern: string): string =>
  [...pattern]
    .map((c, i) => `frame:${i} pts:${i * 800} pts_time:${(i * STEP).toFixed(3)}\nlavfi.astats.Overall.RMS_level=${c === '_' ? -60 : c === 'O' ? -12 : -30}`)
    .join('\n')

describe('clipSpeech', () => {
  let root: string
  let dir: string
  let clip: RunClip
  let calls: Array<{ cmd: string; args: readonly string[] }>

  // talk 0–1 s, quiet 1–2 s, talk 2–3 s, a shout at 3–3.5 s
  const AUDIO = `${'.'.repeat(20)}${'_'.repeat(20)}${'.'.repeat(20)}${'O'.repeat(10)}`
  const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, { cmd, args }]
    if (cmd === 'whisper-cli') {
      const transcription = [
        { offsets: { from: 0, to: 900 }, text: ' Allora.' },
        { offsets: { from: 900, to: 2600 }, text: ' ehm' },
        { offsets: { from: 3000, to: 3400 }, text: ' NO' },
      ]
      await writeFile(`${args[args.indexOf('-of') + 1]}.json`, JSON.stringify({ transcription }))
      return { stdout: '', stderr: '' }
    }
    if (args.includes('-af')) return { stdout: levelsPrint(AUDIO), stderr: '' }
    return writeOutputs(cmd, args)
  }
  const deps = { run, ffmpeg: 'ffmpeg', subtitles: { whisper: 'whisper-cli', model: '/models/model.bin' } }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-speech-'))
    dir = await makeRun(root, 'run1')
    clip = (await getRun(root, 'run1')).clips[0]!
    calls = []
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('maps the speech of the clip on the VOD clock, with the reaction heard near the chat peak', async () => {
    const speech = await clipSpeech(root, 'run1', clip.rank, deps)
    const at = clip.sourceStart
    expect(speech.map.words.map((w) => [w.text, w.start - at, w.end - at, w.kind])).toEqual([
      ['Allora.', 0, expect.closeTo(0.9, 3), 'word'],
      ['ehm', expect.closeTo(2, 3), expect.closeTo(2.6, 3), 'filler'],
      ['NO', expect.closeTo(3, 3), expect.closeTo(3.4, 3), 'word'],
    ])
    expect(speech.map.pauses.map((p) => [p.start - at, p.end - at])).toEqual([[expect.closeTo(1, 3), expect.closeTo(2, 3)]])
    expect(speech.peakAt).toBe(clip.peakAt)
  })

  it('caches the level series next to the source, so a second call runs nothing', async () => {
    await clipSpeech(root, 'run1', clip.rank, deps)
    const cached = await readFile(join(dir, clip.file!.replace(/\.mp4$/, '.source.levels.txt')), 'utf8')
    expect(cached).toContain('RMS_level')
    calls = []
    await clipSpeech(root, 'run1', clip.rank, deps)
    expect(calls).toEqual([])
  })

  it('reads 50 ms RMS levels without touching stdin', () => {
    const args = levelsArgs('/in/clip.source.mp4')
    expect(args.slice(0, 3)).toEqual(['-nostdin', '-i', '/in/clip.source.mp4'])
    expect(args.join(' ')).toContain('asetnsamples=800')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
  })

  it('answers 503 without whisper', async () => {
    await expect(clipSpeech(root, 'run1', clip.rank, { run, ffmpeg: 'ffmpeg' })).rejects.toMatchObject({ status: 503 })
  })

  it('answers 404 for an unknown clip', async () => {
    await expect(clipSpeech(root, 'run1', 99, deps)).rejects.toMatchObject({ status: 404 })
  })
})
