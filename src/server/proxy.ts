/**
 * The editor's playback proxy (spec §6.1): clip-NN.proxy.mp4 beside the clip, encoded from the horizontal source the
 * first time it is asked for and again whenever the source is newer. One encode per clip at a time; a second request
 * meanwhile gets 409 instead of a second ffmpeg.
 */
import { rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { proxyArgs } from '../infra/media.ts'
import type { CommandRunner } from '../infra/process.ts'
import { HttpError } from './errors.ts'
import { clipName, getRun, runDir } from './runs.ts'

export interface ProxyDeps {
  readonly run: CommandRunner
  readonly ffmpeg: string
}

export interface Proxies {
  /** Absolute path of an up-to-date proxy, encoding it first when needed. */
  readonly path: (root: string, id: string, rank: number) => Promise<string>
}

const mtimeOf = (path: string): Promise<number | null> =>
  stat(path).then(
    (info) => info.mtimeMs,
    () => null,
  )

export function createProxies(deps: ProxyDeps): Proxies {
  const encoding = new Set<string>()

  async function encode(source: string, proxy: string): Promise<void> {
    // one name per clip: the lock serialises encodes, and a file left by a killed server is simply overwritten
    const tmp = proxy.replace(/\.mp4$/, '.tmp.mp4')
    try {
      await deps.run(deps.ffmpeg, proxyArgs(source, tmp))
      await rename(tmp, proxy)
    } catch (error: unknown) {
      await rm(tmp, { force: true })
      throw error
    }
  }

  async function path(root: string, id: string, rank: number): Promise<string> {
    const dir = runDir(root, id)
    const clip = (await getRun(root, id)).clips.find((candidate) => candidate.rank === rank)
    if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
    if (!clip.sourceFile) throw new HttpError(409, `Clip ${rank} was never cut, there is nothing to play`)

    const source = join(dir, clip.sourceFile)
    const proxy = join(dir, `${clipName(rank)}.proxy.mp4`)
    const key = `${dir}#${rank}`
    const sourceTime = await mtimeOf(source)
    if (sourceTime === null) throw new HttpError(409, `The source video of clip ${rank} is missing, there is nothing to play`)
    const proxyTime = await mtimeOf(proxy)
    if (proxyTime !== null && proxyTime >= sourceTime) return proxy

    // checked and claimed in one synchronous step, so two requests can never both start ffmpeg
    if (encoding.has(key)) throw new HttpError(409, `The proxy of clip ${rank} is being prepared, try again in a moment`)
    encoding.add(key)
    try {
      await encode(source, proxy)
    } finally {
      encoding.delete(key)
    }
    return proxy
  }

  return { path }
}
