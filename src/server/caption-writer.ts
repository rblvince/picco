import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assembleCaption, buildCaptionPrompt, type CaptionDraft } from '../core/caption-draft.ts'
import { parseTwitchDownloaderChat } from '../core/chat-parse.ts'
import { clipWords, parseWhisperWords } from '../core/subtitles.ts'
import type { ChatMessage } from '../core/types.ts'
import { HttpError } from './errors.ts'
import { getRun, runDir, type RunClip } from './runs.ts'

/** Turns the prompt into caption drafts; the Claude call lives behind this seam so tests never hit the API. */
export type CaptionGenerator = (prompt: string) => Promise<readonly CaptionDraft[]>

export interface CaptionWriter {
  /** Finished captions (hook, credit, question, hashtags) for one clip. */
  suggest(runId: string, rank: number): Promise<string[]>
}

export interface CaptionWriterDeps {
  readonly outputRoot: string
  readonly generate: CaptionGenerator
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

/** Transcript of the current range; empty until the clip has been rendered with subtitles. */
async function transcript(dir: string, clip: RunClip): Promise<string> {
  if (!clip.sourceFile) return ''
  const cache = join(dir, clip.sourceFile.replace(/\.mp4$/, '.words.json'))
  try {
    const words = parseWhisperWords(JSON.parse(await readFile(cache, 'utf8')))
    return clipWords(words, clip.start - clip.sourceStart, clip.end - clip.start)
      .map((word) => word.text)
      .join(' ')
  } catch (error: unknown) {
    if (isMissing(error)) return ''
    throw error
  }
}

/** Chat messages of the run written in [from, to] (VOD seconds); none when the run has no chat log. */
export async function timedChatBetween(dir: string, from: number, to: number): Promise<ChatMessage[]> {
  try {
    const log = parseTwitchDownloaderChat(JSON.parse(await readFile(join(dir, 'chat.json'), 'utf8')))
    return log.messages.filter((m) => m.offsetSeconds >= from && m.offsetSeconds <= to)
  } catch (error: unknown) {
    if (isMissing(error)) return []
    throw error
  }
}

export async function chatBetween(dir: string, from: number, to: number): Promise<string[]> {
  return (await timedChatBetween(dir, from, to)).map((m) => m.text)
}

/** Chat messages written while the clip plays (VOD seconds). */
const chatDuring = (dir: string, clip: RunClip): Promise<string[]> => chatBetween(dir, clip.start, clip.end)

export function createCaptionWriter({ outputRoot, generate }: CaptionWriterDeps): CaptionWriter {
  return {
    async suggest(runId, rank) {
      const run = await getRun(outputRoot, runId)
      const clip = run.clips.find((c) => c.rank === rank)
      if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${runId}`)
      const dir = runDir(outputRoot, runId)
      const [spoken, chat] = await Promise.all([transcript(dir, clip), chatDuring(dir, clip)])
      const drafts = await generate(buildCaptionPrompt({ streamer: run.streamer, transcript: spoken, chat }))
      return drafts.map((draft) => assembleCaption(draft, run.streamer))
    },
  }
}
