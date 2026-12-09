import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandResult } from '../../src/infra/process.ts'
import { previewClip, renderClip } from '../../src/server/render.ts'
import { getRun } from '../../src/server/runs.ts'
import { makeRun, writeOutputs, SOURCE_VIDEO } from './helpers.ts'
const probe = async (): Promise<typeof SOURCE_VIDEO> => SOURCE_VIDEO

interface Call {
  readonly cmd: string
  readonly args: readonly string[]
}

describe('renderClip', () => {
  let root: string
  let calls: Call[]

  const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, { cmd, args }]
    return writeOutputs(cmd, args)
  }
  const deps = { run, ffmpeg: 'ffmpeg', probe }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-render-'))
    calls = []
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('re-renders a trimmed range of the source with a new layout', async () => {
    const dir = await makeRun(root, 'run1')
    const before = (await getRun(root, 'run1')).clips[0]!
    const start = before.sourceStart + 5
    const end = before.sourceEnd - 5

    const clip = await renderClip(root, 'run1', 1, { layout: { kind: 'crop' }, start, end }, deps)

    const args = calls[0]!.args
    expect(args[args.indexOf('-ss') + 1]).toBe('5.000')
    expect(args[args.indexOf('-i') + 1]).toBe(join(dir, 'clip-01.source.mp4'))
    expect(args[args.indexOf('-t') + 1]).toBe((end - start).toFixed(3))
    expect(args).toContain('-filter_complex')
    expect(clip).toMatchObject({ start, end, layout: { kind: 'crop' }, status: 'pending' })
    expect((await getRun(root, 'run1')).clips[0]).toMatchObject({ start, end, layout: { kind: 'crop' } })
  })

  it('keeps the clip horizontal when the layout is none', async () => {
    await makeRun(root, 'run1')
    const before = (await getRun(root, 'run1')).clips[0]!

    await renderClip(root, 'run1', 1, { layout: null, start: before.sourceStart, end: before.sourceEnd }, deps)

    expect(calls[0]!.args).not.toContain('-filter_complex')
  })

  it('preserves the original cut of horizontal runs before rendering over it', async () => {
    const dir = await makeRun(root, 'flat', null)
    const before = (await getRun(root, 'flat')).clips[0]!

    const clip = await renderClip(
      root,
      'flat',
      1,
      { layout: { kind: 'blur' }, start: before.sourceStart, end: before.sourceEnd },
      deps,
    )

    expect(existsSync(join(dir, 'clip-01.source.mp4'))).toBe(true)
    expect(calls[0]!.args[calls[0]!.args.indexOf('-i') + 1]).toBe(join(dir, 'clip-01.source.mp4'))
    expect(clip.sourceFile).toBe('clip-01.source.mp4')
  })

  it.each([
    ['starts before the source', -1, 0],
    ['ends after the source', 0, 1],
    ['is too short', 0, 'short'],
  ] as const)('rejects a range that %s', async (_name, startShift, endShift) => {
    await makeRun(root, 'run1')
    const { sourceStart, sourceEnd } = (await getRun(root, 'run1')).clips[0]!
    const start = sourceStart + startShift
    const end = endShift === 'short' ? sourceStart + 2 : sourceEnd + endShift

    await expect(renderClip(root, 'run1', 1, { layout: null, start, end }, deps)).rejects.toMatchObject({
      status: 400,
    })
    expect(calls).toEqual([])
  })

  it('leaves the published clip and the review untouched when ffmpeg fails', async () => {
    const dir = await makeRun(root, 'run1')
    const before = (await getRun(root, 'run1')).clips[0]!
    const original = await readFile(join(dir, 'clip-01.mp4'), 'utf8')
    const failing = async (): Promise<CommandResult> => {
      throw new Error('ffmpeg failed with exit code 1')
    }

    await expect(
      renderClip(root, 'run1', 1, { layout: { kind: 'crop' }, start: before.start, end: before.end }, {
        run: failing,
        ffmpeg: 'ffmpeg',
        probe,
      }),
    ).rejects.toThrow(/ffmpeg failed/)

    expect(await readFile(join(dir, 'clip-01.mp4'), 'utf8')).toBe(original)
    expect((await getRun(root, 'run1')).clips[0]?.layout).toEqual({ kind: 'blur' })
  })
  it('cuts the marked parts out, joins the rest and remembers the cuts', async () => {
    await makeRun(root, 'run1')
    const before = (await getRun(root, 'run1')).clips[0]!
    const start = before.sourceStart
    const end = before.sourceEnd
    const cuts = [{ start: start + 2, end: start + 4 }]

    const clip = await renderClip(root, 'run1', 1, { layout: { kind: 'crop' }, start, end, cuts }, deps)

    const filter = calls[0]!.args[calls[0]!.args.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain('[0:v]trim=start=0.000:end=2.000')
    expect(filter).toContain(`[0:v]trim=start=4.000:end=${(end - start).toFixed(3)}`)
    expect(filter).toContain('concat=n=2:v=1:a=1')
    expect(clip.cuts).toEqual(cuts)
    expect((await getRun(root, 'run1')).clips[0]!.cuts).toEqual(cuts)
  })

  it('refuses cuts on a horizontal clip and cuts that leave too little', async () => {
    await makeRun(root, 'run1')
    const { sourceStart: start, sourceEnd: end } = (await getRun(root, 'run1')).clips[0]!

    await expect(renderClip(root, 'run1', 1, { layout: null, start, end, cuts: [{ start, end: start + 1 }] }, deps)).rejects.toMatchObject({ status: 400 })
    await expect(renderClip(root, 'run1', 1, { layout: { kind: 'crop' }, start, end, cuts: [{ start, end: end - 2 }] }, deps)).rejects.toMatchObject({ status: 400 })
    expect(calls).toEqual([])
  })

  describe('with subtitles', () => {
    const subtitles = { whisper: 'whisper-cli', model: '/models/model.bin' }
    /** whisper.cpp writes `<-of>.json`: two words 1s and 2s into the source. */
    const transcript = {
      transcription: [
        { offsets: { from: 6000, to: 6400 }, text: ' ciao' },
        { offsets: { from: 6400, to: 7000 }, text: ' ragazzi' },
      ],
    }
    const runWithWhisper = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
      calls = [...calls, { cmd, args }]
      if (cmd === 'whisper-cli') {
        await writeFile(`${args[args.indexOf('-of') + 1]}.json`, JSON.stringify(transcript))
        return { stdout: '', stderr: '' }
      }
      return writeOutputs(cmd, args)
    }
    const subtitleDeps = { run: runWithWhisper, ffmpeg: 'ffmpeg', subtitles, probe }

    it('transcribes the source and burns the cues into the vertical render', async () => {
      const dir = await makeRun(root, 'run1')
      const before = (await getRun(root, 'run1')).clips[0]!
      const request = { layout: { kind: 'blur' } as const, start: before.sourceStart + 5, end: before.sourceEnd, subtitles: true }
      let ass = ''
      const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
        const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
        const match = /ass=filename='([^']+)'/.exec(filter)
        if (match) ass = await readFile(match[1]!, 'utf8')
        return runWithWhisper(cmd, args)
      }

      const clip = await renderClip(root, 'run1', 1, request, { ...subtitleDeps, run })

      expect(calls.map((c) => c.cmd)).toEqual(['ffmpeg', 'whisper-cli', 'ffmpeg'])
      expect(calls[0]!.args).toContain(join(dir, 'clip-01.source.mp4'))
      expect(ass).toMatch(/Dialogue: 0,0:00:01\.00,0:00:01\.40,Caption,,0,0,0,,\{[^}]*\\3c&H1AE0FF&[^}]*\}CIAO\{\\r\}\\h\\hRAGAZZI/)
      expect(ass).toMatch(/^Dialogue: 1,0:00:00\.00,.*,Bar,/m)
      expect(ass).toMatch(/,DBlack,.*PICCO$/m)
      expect(ass).toMatch(/,DBold,.*CHAT$/m)
      const peak = (before.peakAt - request.start).toFixed(3)
      expect(calls.at(-1)!.args[calls.at(-1)!.args.indexOf('-filter_complex') + 1]).toContain(`in/30-${peak}`)
      expect(calls.at(-1)!.args[calls.at(-1)!.args.indexOf('-filter_complex') + 1]).toContain('xfade=transition=fade')
      expect(calls.at(-1)!.args[calls.at(-1)!.args.indexOf('-af') + 1]).toContain('afade=t=out')
      expect(clip.subtitles).toBe(true)
      expect((await readdir(dir)).filter((f) => f.endsWith('.ass') || f.endsWith('.wav'))).toEqual([])
    })

    it('shifts captions, peak and loop onto the edited timeline', async () => {
      await makeRun(root, 'run1')
      const before = (await getRun(root, 'run1')).clips[0]!
      const start = before.sourceStart + 5
      const cuts = [{ start, end: start + 0.5 }]
      const request = { layout: { kind: 'blur' } as const, start, end: before.sourceEnd, subtitles: true, cuts }
      let ass = ''
      const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
        const match = /ass=filename='([^']+)'/.exec(args[args.indexOf('-filter_complex') + 1] ?? '')
        if (match) ass = await readFile(match[1]!, 'utf8')
        return runWithWhisper(cmd, args)
      }

      await renderClip(root, 'run1', 1, request, { ...subtitleDeps, run })

      const args = calls.at(-1)!.args
      const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
      const kept = before.sourceEnd - start - 0.5
      expect(ass).toMatch(/Dialogue: 0,0:00:00\.50,0:00:00\.90,Caption,/)
      expect(filter).toContain(`in/30-${(before.peakAt - start - 0.5).toFixed(3)}`)
      expect(filter).toContain(`offset=${(kept - 0.35).toFixed(3)}`)
      // a cut at the very start leaves one segment: no join, so the loop fade runs in -af
      expect(args.join(' ')).toContain(`afade=t=out:st=${(kept - 0.3).toFixed(3)}`)
    })

    it('reuses the cached transcript on the next render', async () => {
      await makeRun(root, 'run1')
      const { sourceStart, sourceEnd } = (await getRun(root, 'run1')).clips[0]!
      const request = { layout: { kind: 'crop' } as const, start: sourceStart, end: sourceEnd, subtitles: true }

      await renderClip(root, 'run1', 1, request, subtitleDeps)
      await renderClip(root, 'run1', 1, request, subtitleDeps)

      expect(calls.filter((c) => c.cmd === 'whisper-cli')).toHaveLength(1)
    })

    it('burns subtitles even when the output folder has characters a filter path cannot carry', async () => {
      const accented = await mkdtemp(join(tmpdir(), "picco-città d'arte-"))
      try {
        await makeRun(accented, 'run1')
        const { sourceStart, sourceEnd } = (await getRun(accented, 'run1')).clips[0]!
        const request = { layout: { kind: 'blur' } as const, start: sourceStart, end: sourceEnd, subtitles: true }

        const clip = await renderClip(accented, 'run1', 1, request, subtitleDeps)

        expect(clip.subtitles).toBe(true)
      } finally {
        await rm(accented, { recursive: true, force: true })
      }
    })

    it('rejects subtitles on a horizontal clip', async () => {
      await makeRun(root, 'run1')
      const { sourceStart, sourceEnd } = (await getRun(root, 'run1')).clips[0]!

      await expect(
        renderClip(root, 'run1', 1, { layout: null, start: sourceStart, end: sourceEnd, subtitles: true }, subtitleDeps),
      ).rejects.toMatchObject({ status: 400 })
      expect(calls).toEqual([])
    })

    it('reports subtitles as unavailable when whisper is not configured', async () => {
      await makeRun(root, 'run1')
      const { sourceStart, sourceEnd } = (await getRun(root, 'run1')).clips[0]!

      await expect(
        renderClip(root, 'run1', 1, { layout: { kind: 'blur' }, start: sourceStart, end: sourceEnd, subtitles: true }, deps),
      ).rejects.toMatchObject({ status: 503 })
      expect(calls).toEqual([])
    })

    it('removes the subtitle script when ffmpeg fails', async () => {
      const dir = await makeRun(root, 'run1')
      const { sourceStart, sourceEnd } = (await getRun(root, 'run1')).clips[0]!
      const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
        if (args.includes('-filter_complex')) throw new Error('ffmpeg failed with exit code 1')
        return runWithWhisper(cmd, args)
      }
      const request = { layout: { kind: 'blur' } as const, start: sourceStart, end: sourceEnd, subtitles: true }

      await expect(renderClip(root, 'run1', 1, request, { ...subtitleDeps, run })).rejects.toThrow(/ffmpeg failed/)

      expect((await readdir(dir)).filter((f) => f.endsWith('.ass'))).toEqual([])
      expect((await getRun(root, 'run1')).clips[0]?.subtitles).toBe(false)
    })
  })
})

describe('previewClip', () => {
  let root: string
  let calls: Call[]

  const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, { cmd, args }]
    const output = args.at(-1)
    if (output?.endsWith('.jpg')) await writeFile(output, 'fake jpeg')
    return { stdout: '', stderr: '' }
  }
  const deps = { run, ffmpeg: 'ffmpeg', probe }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-preview-'))
    calls = []
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('renders one frame of the horizontal source with the layout and leaves no file behind', async () => {
    const dir = await makeRun(root, 'run1')

    const image = await previewClip(root, 'run1', 1, { layout: { kind: 'zoom' }, at: 2.5 }, deps)

    expect(image.toString()).toBe('fake jpeg')
    const args = calls[0]!.args
    expect(args[args.indexOf('-i') + 1]).toBe(join(dir, 'clip-01.source.mp4'))
    expect(args[args.indexOf('-ss') + 1]).toBe('2.500')
    expect(args).toEqual(expect.arrayContaining(['-frames:v', '1']))
    expect(existsSync(args.at(-1)!)).toBe(false)
  })

  it('clamps the frame time inside the source cut', async () => {
    await makeRun(root, 'run1')
    const clip = (await getRun(root, 'run1')).clips[0]!

    await previewClip(root, 'run1', 1, { layout: { kind: 'blur' }, at: 99_999 }, deps)

    const args = calls[0]!.args
    expect(Number(args[args.indexOf('-ss') + 1])).toBeLessThan(clip.sourceEnd - clip.sourceStart)
  })

  it('answers 409 when no video of the clip is left, instead of letting ffmpeg fail', async () => {
    const dir = await makeRun(root, 'run1')
    await rm(join(dir, 'clip-01.source.mp4'))
    await rm(join(dir, 'clip-01.mp4'))

    await expect(previewClip(root, 'run1', 1, { layout: { kind: 'blur' }, at: 0 }, deps)).rejects.toMatchObject({ status: 409 })
    expect(calls).toHaveLength(0)
  })

  it('refuses a missing clip', async () => {
    await makeRun(root, 'run1')

    await expect(previewClip(root, 'run1', 9, { layout: { kind: 'blur' }, at: 0 }, deps)).rejects.toThrow(/not found/)
  })
})

