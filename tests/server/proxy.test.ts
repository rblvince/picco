import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandResult } from '../../src/infra/process.ts'
import { createProxies } from '../../src/server/proxy.ts'
import { getRun, type RunClip } from '../../src/server/runs.ts'
import { makeRun, writeOutputs } from './helpers.ts'

describe('clip proxies', () => {
  let root: string
  let dir: string
  let clip: RunClip
  let calls: Array<readonly string[]>

  const run = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
    calls = [...calls, args]
    return writeOutputs(cmd, args)
  }
  const proxies = () => createProxies({ run, ffmpeg: 'ffmpeg' })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-proxy-'))
    dir = await makeRun(root, 'run1')
    clip = (await getRun(root, 'run1')).clips[0]!
    calls = []
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('encodes the proxy from the horizontal source the first time, then reuses it', async () => {
    const service = proxies()

    const path = await service.path(root, 'run1', 1)

    expect(path).toBe(join(dir, 'clip-01.proxy.mp4'))
    expect(await readFile(path, 'utf8')).toBe('fake output of ffmpeg')
    expect(calls[0]?.[calls[0].indexOf('-i') + 1]).toBe(join(dir, clip.sourceFile!))
    expect(await service.path(root, 'run1', 1)).toBe(path)
    expect(calls).toHaveLength(1)
    expect((await readdir(dir)).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('encodes it again when the source is newer than the proxy', async () => {
    const service = proxies()
    const path = await service.path(root, 'run1', 1)
    const later = new Date(Date.now() + 60_000)
    await utimes(join(dir, clip.sourceFile!), later, later)

    await service.path(root, 'run1', 1)

    expect(calls).toHaveLength(2)
  })

  it('answers 409 while the same proxy is being encoded', async () => {
    // Created up front so finish() works even if ffmpeg has not been reached yet.
    let finish = (): void => {}
    const released = new Promise<void>((resolve) => (finish = resolve))
    const slow = async (cmd: string, args: readonly string[]): Promise<CommandResult> => {
      await released
      return writeOutputs(cmd, args)
    }
    const service = createProxies({ run: slow, ffmpeg: 'ffmpeg' })

    const first = service.path(root, 'run1', 1)
    await expect(service.path(root, 'run1', 1)).rejects.toMatchObject({ status: 409 })
    finish()
    await expect(first).resolves.toBe(join(dir, 'clip-01.proxy.mp4'))
  })

  it('leaves nothing behind and frees the clip when ffmpeg fails', async () => {
    const failing = async (_cmd: string, args: readonly string[]): Promise<CommandResult> => {
      await writeFile(String(args.at(-1)), 'partial')
      throw new Error('ffmpeg failed with exit code 1')
    }
    const service = createProxies({ run: failing, ffmpeg: 'ffmpeg' })

    await expect(service.path(root, 'run1', 1)).rejects.toThrow(/exit code 1/)
    expect((await readdir(dir)).filter((name) => name.includes('proxy'))).toEqual([])
    await expect(service.path(root, 'run1', 1)).rejects.toThrow(/exit code 1/)
  })

  it('refuses a missing clip, a clip never cut and a missing source', async () => {
    await expect(proxies().path(root, 'run1', 9)).rejects.toMatchObject({ status: 404 })
    await rm(join(dir, clip.sourceFile!))
    await rm(join(dir, clip.file!))
    await expect(proxies().path(root, 'run1', 1)).rejects.toMatchObject({ status: 409 })
    const analysisPath = join(dir, 'analysis.json')
    const analysis = JSON.parse(await readFile(analysisPath, 'utf8'))
    analysis.clips[0].file = null
    await writeFile(analysisPath, JSON.stringify(analysis))
    await expect(proxies().path(root, 'run1', 1)).rejects.toMatchObject({ status: 409 })
    expect(existsSync(join(dir, 'clip-01.proxy.mp4'))).toBe(false)
    expect(calls).toEqual([])
  })
})
