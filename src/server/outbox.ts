/**
 * The outbox: clips that passed the «Monta» step (approved, rendered with subtitles) are copied to
 * `output/da-pubblicare/<run>-clip-NN/` with their description, waiting for Jarvis to post them on
 * TikTok from the browser. Once posted, the folder moves to `output/pubblicati/`.
 */
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildCaption } from '../core/caption.ts'
import type { ClipKey } from '../core/library.ts'
import { clipName, getRun, runDir } from './runs.ts'

export const OUTBOX_DIR = 'da-pubblicare'
export const POSTED_DIR = 'pubblicati'

export interface OutboxCard {
  readonly runId: string
  readonly rank: number
  readonly streamer: string | null
  readonly caption: string
  readonly exportedAt: string
}

export interface Outbox {
  /** Brings the clip's export in line with its state: written when ready, removed otherwise. */
  sync(key: ClipKey): Promise<OutboxCard | null>
  /** Moves a posted clip out of the waiting folder. */
  posted(key: ClipKey): Promise<void>
}

export const outboxFolder = (key: ClipKey): string => `${key.runId}-${clipName(key.rank)}`

export function createOutbox(outputRoot: string, now: () => Date): Outbox {
  const waiting = (key: ClipKey): string => join(outputRoot, OUTBOX_DIR, outboxFolder(key))
  const done = (key: ClipKey): string => join(outputRoot, POSTED_DIR, outboxFolder(key))

  return {
    async sync(key) {
      runDir(outputRoot, key.runId) // validates the id before any path is built from it
      if (existsSync(done(key))) return null
      const run = await getRun(outputRoot, key.runId)
      const clip = run.clips.find((c) => c.rank === key.rank)
      const dir = waiting(key)
      if (!clip?.file || clip.status !== 'approved' || !clip.subtitles) {
        await rm(dir, { recursive: true, force: true })
        return null
      }
      const caption = clip.caption ?? buildCaption({ streamer: run.streamer })
      const card: OutboxCard = { runId: key.runId, rank: key.rank, streamer: run.streamer, caption, exportedAt: now().toISOString() }
      await mkdir(dir, { recursive: true })
      await copyFile(join(runDir(outputRoot, key.runId), clip.file), join(dir, 'video.mp4'))
      await writeFile(join(dir, 'descrizione.txt'), `${caption}\n`)
      await writeFile(join(dir, 'scheda.json'), `${JSON.stringify(card, null, 2)}\n`)
      return card
    },

    async posted(key) {
      runDir(outputRoot, key.runId)
      if (!existsSync(waiting(key))) return
      await mkdir(join(outputRoot, POSTED_DIR), { recursive: true })
      // A stale copy from an earlier post would make the rename fail after the library already says published.
      await rm(done(key), { recursive: true, force: true })
      await rename(waiting(key), done(key))
    },
  }
}
