/**
 * Editor projects stored beside their clip as clip-NN.project.json. The path comes only from the validated
 * run id and rank; writes are queued per clip and atomic, and a stale revision is refused so two tabs
 * never silently overwrite each other.
 */
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { z } from 'zod'
import { migrateLegacy, type SourceVideo } from '../core/edl/migrate.ts'
import { projectSchema } from '../core/edl/schema.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { HttpError } from './errors.ts'
import { clipName, getRun, queued, runDir, type RunClip } from './runs.ts'

/** Reads size and frame rate of a source file; injected so tests never spawn ffmpeg. */
export type SourceProbe = (path: string) => Promise<SourceVideo>

const projectFile = (dir: string, rank: number): string => join(dir, `${clipName(rank)}.project.json`)

/** First zod issue as `path: message`, so the editor can point at the offending field. */
export function issueMessage(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Invalid project'
  const path = issue.path.map(String).join('.')
  return path ? `${path}: ${issue.message}` : issue.message
}

async function findClip(root: string, id: string, rank: number): Promise<RunClip> {
  const clip = (await getRun(root, id)).clips.find((candidate) => candidate.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
  return clip
}

async function readStored(dir: string, rank: number): Promise<ClipProject | null> {
  const path = projectFile(dir, rank)
  if (!existsSync(path)) return null
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw new HttpError(500, `Project of clip ${rank} is unreadable`)
  }
  const parsed = projectSchema.safeParse(raw)
  if (!parsed.success) throw new HttpError(500, `Project of clip ${rank} is malformed`)
  return parsed.data
}

/** The saved project of a clip, or its legacy edit migrated on the fly (nothing is written). */
export async function openProject(root: string, id: string, rank: number, probe: SourceProbe): Promise<ClipProject> {
  const dir = runDir(root, id)
  const clip = await findClip(root, id, rank)
  const stored = await readStored(dir, rank)
  if (stored) return stored
  if (!clip.sourceFile) throw new HttpError(409, `Clip ${rank} was never cut, so there is nothing to edit`)
  const source = await probe(join(dir, clip.sourceFile))
  return migrateLegacy(clip.layout ?? { kind: 'blur' }, clip, source)
}

/** Validates an untrusted project against its clip; 400 with the field path when it does not fit. */
export function validateProject(input: unknown, clip: RunClip): ClipProject {
  const parsed = projectSchema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, issueMessage(parsed.error))
  const { source } = parsed.data
  if (source.start !== clip.sourceStart || source.end !== clip.sourceEnd) {
    throw new HttpError(400, 'source: does not match the source of this clip')
  }
  return parsed.data
}

export function saveProject(root: string, id: string, rank: number, input: unknown): Promise<{ revision: number }> {
  const dir = runDir(root, id)
  return queued(`${dir}#project-${rank}`, async () => {
    const project = validateProject(input, await findClip(root, id, rank))
    const current = (await readStored(dir, rank))?.revision ?? 0
    if (project.revision !== current) throw new HttpError(409, 'The project changed in another tab: reload it before saving')

    const next: ClipProject = { ...project, revision: current + 1 }
    const path = projectFile(dir, rank)
    const tmp = `${path}.tmp`
    try {
      await writeFile(tmp, JSON.stringify(next, null, 2))
      await rename(tmp, path)
    } catch (error: unknown) {
      await rm(tmp, { force: true })
      throw error
    }
    return { revision: next.revision }
  })
}
