import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CommandResult } from '../../src/infra/process.ts'
import type { Layout } from '../../src/infra/vertical.ts'
import { runPipeline } from '../../src/pipeline.ts'
import { toChatExport } from '../fixtures.ts'

export const bins = { ytDlp: 'yt-dlp', twitchDownloader: 'TwitchDownloaderCLI', ffmpeg: 'ffmpeg' }

/** Fake command runner that "produces" the output file (always the last argument). */
export async function writeOutputs(cmd: string, args: readonly string[]): Promise<CommandResult> {
  const output = args.at(-1)
  if (output?.endsWith('.mp4')) await writeFile(output, `fake output of ${cmd}`)
  return { stdout: '', stderr: '' }
}

/** What the fake sources would probe as. */
export const SOURCE_VIDEO = { width: 1920, height: 1080, fps: 30 }

/** Creates a finished run folder (analysis.json + fake clip files) like the pipeline would. */
export async function makeRun(root: string, id: string, layout: Layout | null = { kind: 'blur' }): Promise<string> {
  const dir = join(root, id)
  await mkdir(dir, { recursive: true })
  const chatFile = join(dir, 'chat.json')
  await writeFile(chatFile, JSON.stringify(toChatExport(2400)))
  await runPipeline(
    { chatFile, videoFile: '/videos/vod.mp4', outDir: dir, maxClips: 2, cut: true, bins, layout },
    { run: writeOutputs, log: () => {}, probe: async () => SOURCE_VIDEO },
  )
  return dir
}
