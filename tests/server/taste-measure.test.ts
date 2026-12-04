import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandRunner } from '../../src/infra/process.ts'
import { FEATURES_VERSION, mediaArgs, measureClip, measureRun, type MeasureTools } from '../../src/server/taste-measure.ts'
import { makeRun } from './helpers.ts'

const RUN = '2001234567-20261204-120000'
const FFMPEG_STDERR = ['[blackdetect @ 0x1] black_start:0 black_end:1 black_duration:1', '[Parsed_ebur128_0 @ 0x2] Summary:', '    I:   -20.5 LUFS', '    LRA:   6.0 LU'].join('\n')
const WHISPER_JSON = { transcription: [{ offsets: { from: 1000, to: 1500 }, text: ' ciao' }] }

interface Call {
  readonly cmd: string
  readonly args: readonly string[]
}

/** Fake ffmpeg/whisper: records each call, answers the media pass with canned stderr and writes whisper's JSON. */
function fakeTools(calls: Call[]): MeasureTools {
  const run: CommandRunner = async (cmd, args) => {
    calls.push({ cmd, args })
    if (cmd === 'whisper-cli') {
      const outBase = args[args.indexOf('-of') + 1]
      await writeFile(`${outBase}.json`, JSON.stringify(WHISPER_JSON))
    }
    return { stdout: '', stderr: cmd === 'ffmpeg' && args.includes('-af') ? FFMPEG_STDERR : '' }
  }
  return { ffmpeg: 'ffmpeg', run, subtitles: { whisper: 'whisper-cli', model: '/models/m.bin' }, transcribe: run }
}

const NOW = () => new Date('2026-12-04T12:00:00Z')

describe('taste measurement', () => {
  let root: string
  let calls: Call[]

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-taste-'))
    calls = []
    await makeRun(root, RUN)
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('writes a versioned features file next to the clip', async () => {
    await measureClip(root, RUN, 1, fakeTools(calls), NOW)

    const saved = JSON.parse(await readFile(join(root, RUN, 'clip-01.features.json'), 'utf8'))
    expect(saved.version).toBe(FEATURES_VERSION)
    expect(saved.measuredAt).toBe('2026-12-04T12:00:00.000Z')
    expect(saved.features.context.streamer).toBe('TestStreamer')
    expect(saved.features.chat.messagesPerSecond).toBeGreaterThan(0)
    expect(saved.features.media).toMatchObject({ integratedLufs: -20.5, loudnessRange: 6 })
    expect(saved.features.speech.wordsPerSecond).toBeGreaterThan(0)
  })

  it('never looks at the review: the same clip measures the same whatever its status', async () => {
    const reviewPath = join(root, RUN, 'review.json')
    await writeFile(reviewPath, JSON.stringify({ clips: { '1': { status: 'approved', start: 0, end: 1 } } }))
    const approved = await measureClip(root, RUN, 1, fakeTools(calls), NOW)
    // A review that cannot even be parsed must not matter either.
    await writeFile(reviewPath, '{ not json')
    const unreadable = await measureClip(root, RUN, 1, fakeTools(calls), NOW)

    expect(unreadable.features).toEqual(approved.features)
  })

  it('leaves speech and media empty when the horizontal source is missing', async () => {
    await rm(join(root, RUN, 'clip-02.source.mp4'))

    const record = await measureClip(root, RUN, 2, fakeTools(calls), NOW)

    expect(record.features.speech).toBeNull()
    expect(record.features.media).toBeNull()
    expect(calls).toEqual([])
  })

  it('leaves speech empty when whisper is not installed', async () => {
    const record = await measureClip(root, RUN, 1, { ...fakeTools(calls), subtitles: null }, NOW)

    expect(record.features.speech).toBeNull()
    expect(record.features.media).not.toBeNull()
  })

  it('refuses a clip that is not in the run', async () => {
    await expect(measureClip(root, RUN, 9, fakeTools(calls), NOW)).rejects.toMatchObject({ status: 404 })
  })

  it('measures a whole run and skips clips already measured with this version', async () => {
    const first = await measureRun(root, RUN, fakeTools(calls), NOW)
    const callsAfterFirst = calls.length
    const second = await measureRun(root, RUN, fakeTools(calls), NOW)

    expect(first).toEqual({ measured: 2, skipped: 0, failed: [] })
    expect(second).toEqual({ measured: 0, skipped: 2, failed: [] })
    expect(calls.length).toBe(callsAfterFirst)
  })

  it('measures again a clip saved by an older version', async () => {
    await measureRun(root, RUN, fakeTools(calls), NOW)
    await writeFile(join(root, RUN, 'clip-01.features.json'), JSON.stringify({ version: 0, measuredAt: 'x', features: {} }))

    expect(await measureRun(root, RUN, fakeTools(calls), NOW)).toEqual({ measured: 1, skipped: 1, failed: [] })
  })

  it('keeps going when one clip fails and reports it', async () => {
    const tools = fakeTools(calls)
    const failing: CommandRunner = async (cmd, args) => {
      if (args.some((a) => a.includes('clip-02'))) throw new Error('ffmpeg exploded')
      return tools.run(cmd, args)
    }

    const outcome = await measureRun(root, RUN, { ...tools, run: failing, transcribe: failing }, NOW)

    expect(outcome).toEqual({ measured: 1, skipped: 0, failed: [{ rank: 2, error: 'ffmpeg exploded' }] })
  })
})

describe('mediaArgs', () => {
  it('reads the file in one pass without touching stdin and writes nothing', () => {
    const args = mediaArgs('/runs/r/clip-01.source.mp4')

    expect(args.slice(0, 4)).toEqual(['-hide_banner', '-nostdin', '-i', '/runs/r/clip-01.source.mp4'])
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
    expect(args).toContain('ebur128')
    expect(args.join(' ')).toContain('blackdetect')
    expect(args.join(' ')).toContain('select=gt(scene\\,0.3)')
  })

  it('keeps a hostile path as a single argument after -i', () => {
    const path = '/runs/r/-y; rm -rf ~.mp4'

    expect(mediaArgs(path)[mediaArgs(path).indexOf('-i') + 1]).toBe(path)
  })
})
