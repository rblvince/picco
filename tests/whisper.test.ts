import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractAudioArgs, transcribeClip, whisperArgs } from '../src/infra/whisper.ts'

describe('extractAudioArgs', () => {
  it('extracts 16 kHz mono PCM, the input whisper.cpp expects', () => {
    expect(extractAudioArgs('/runs/r/clip-01.source.mp4', '/runs/r/clip-01.wav')).toEqual([
      '-hide_banner', '-nostdin', '-y', '-i', '/runs/r/clip-01.source.mp4',
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '/runs/r/clip-01.wav',
    ])
  })
})

describe('whisperArgs', () => {
  it('asks for Italian, one word per segment, as JSON next to the clip, on the CPU', () => {
    const args = whisperArgs({ model: '/m/model.bin', audio: '/runs/r/clip-01.wav', outBase: '/runs/r/clip-01.words' })
    expect(args).toEqual([
      '-m', '/m/model.bin', '-f', '/runs/r/clip-01.wav', '-l', 'it',
      '-ml', '1', '-sow', '-oj', '-of', '/runs/r/clip-01.words', '-np', '-ng',
    ])
  })

  it('accepts another language', () => {
    const args = whisperArgs({ model: 'm', audio: 'a.wav', outBase: 'o', language: 'en' })
    expect(args[args.indexOf('-l') + 1]).toBe('en')
  })
})

describe('transcribeClip', () => {
  const transcript = { transcription: [{ offsets: { from: 1000, to: 1500 }, text: ' ciao' }] }
  let dir: string
  let calls: string[]

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'picco-whisper-'))
    calls = []
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const tools = (whisperOutput: string = JSON.stringify(transcript)) => ({
    ffmpeg: 'ffmpeg',
    whisper: 'whisper-cli',
    model: 'm.bin',
    run: async (cmd: string, args: readonly string[]) => {
      calls = [...calls, cmd]
      if (cmd === 'whisper-cli') await writeFile(`${args[args.indexOf('-of') + 1]}.json`, whisperOutput)
      return { stdout: '', stderr: '' }
    },
  })

  it('re-transcribes when the cached transcript is corrupt, and replaces it', async () => {
    const base = join(dir, 'clip-01.source')
    await writeFile(`${base}.words.json`, '{"transcription": [')

    const words = await transcribeClip(`${base}.mp4`, base, tools())

    expect(words).toEqual([{ text: 'ciao', start: 1, end: 1.5 }])
    expect(calls).toEqual(['ffmpeg', 'whisper-cli'])
    expect(JSON.parse(await readFile(`${base}.words.json`, 'utf8'))).toEqual(transcript)
  })

  it('never leaves a half-written transcript or temporary files behind when whisper output is broken', async () => {
    const base = join(dir, 'clip-01.source')

    await expect(transcribeClip(`${base}.mp4`, base, tools('{"trans'))).rejects.toThrow()

    expect(await readdir(dir)).toEqual([])
  })

  it('reuses a valid cached transcript without running anything', async () => {
    const base = join(dir, 'clip-01.source')
    await writeFile(`${base}.words.json`, JSON.stringify(transcript))

    await transcribeClip(`${base}.mp4`, base, tools())

    expect(calls).toEqual([])
  })
})
