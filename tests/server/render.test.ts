import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandResult } from '../../src/infra/process.ts'
import { renderClip } from '../../src/server/render.ts'
import { getRun } from '../../src/server/runs.ts'
import { makeRun, writeOutputs } from './helpers.ts'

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
  const deps = { run, ffmpeg: 'ffmpeg' }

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
      }),
    ).rejects.toThrow(/ffmpeg failed/)

    expect(await readFile(join(dir, 'clip-01.mp4'), 'utf8')).toBe(original)
    expect((await getRun(root, 'run1')).clips[0]?.layout).toEqual({ kind: 'blur' })
  })
})
