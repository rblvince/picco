/**
 * Renders and previews an editor project (spec §9). The project arrives untrusted in the request body and is
 * validated against its clip; rendering never saves it, the editor does that with PUT …/project.
 */
import { randomUUID } from 'node:crypto'
import { access, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { shiftSpans, toOutputTime, type Span } from '../core/cuts.ts'
import { chatCards, chatFeed, type ChatFeed } from '../core/chat-scene.ts'
import { gameBoxOf } from '../core/diretta.ts'
import { bodyTimeline } from '../core/edl/cold-open.ts'
import { bodyOutputTime, emphasisTimes } from '../core/edl/rhythm.ts'
import { cueTimes } from '../core/edl/sound.ts'
import { layerLines } from '../core/edl/compileAss.ts'
import { keptSpansOf, outputDuration } from '../core/edl/evaluate.ts'
import { extentOf, gapsOf } from '../core/edl/segments.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { heatInSpans, hookText, type Signature } from '../core/signature.ts'
import { buildAss, groupCues, wordsInSpans, type Cue } from '../core/subtitles.ts'
import { isPlainKind, projectArgs, projectPreviewArgs, type Layout } from '../infra/vertical.ts'
import { transcribeClip } from '../infra/whisper.ts'
import { chatBetween, timedChatBetween } from './caption-writer.ts'
import { HttpError } from './errors.ts'
import { validateProject } from './projects.ts'
import { ensureSource, subtitleScriptPath, type RenderDeps } from './render.ts'
import { getRun, runDir, updateClipEdit, type RunClip, type RunDetail } from './runs.ts'

export interface ProjectPreviewRequest {
  /** Untrusted until validated against the clip. */
  readonly project: unknown
  /** Seconds into the edited clip (output time). */
  readonly at: number
}

export async function clipOf(root: string, id: string, rank: number): Promise<{ run: RunDetail; clip: RunClip }> {
  const run = await getRun(root, id)
  const clip = run.clips.find((candidate) => candidate.rank === rank)
  if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${id}`)
  return { run, clip }
}

/**
 * What the old review screen should show for this render: the plain presets map back to their layout, a cam
 * preset keeps the clip's own cam region, and anything the old screen cannot express becomes null.
 */
function legacyLayoutOf(project: ClipProject, clip: RunClip): Layout | null {
  const { preset } = project
  if (preset === null) return null
  if (isPlainKind(preset)) return { kind: preset }
  return clip.layout?.kind === preset ? clip.layout : null
}

async function captionCues(source: string, kept: readonly Span[], clip: RunClip, deps: RenderDeps): Promise<Cue[]> {
  if (!deps.subtitles) throw new HttpError(503, 'Subtitles unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  const words = await transcribeClip(source, source.replace(/\.mp4$/, ''), { ...deps.subtitles, ffmpeg: deps.ffmpeg, run: deps.transcribe ?? deps.run })
  return groupCues(wordsInSpans(words, shiftSpans(kept, -clip.sourceStart)))
}

/** Chat read after the peak for the cards: long enough for a burst, short enough to stay on the moment. */
const CHAT_WINDOW_SECONDS = 10

/** The chat written over the kept spans, at its time on the edited clip (`open` seconds in); cut stretches drop out. */
async function feedOf(dir: string, kept: readonly Span[], open: number): Promise<ChatFeed> {
  const first = kept[0]
  const last = kept.at(-1)
  if (!first || !last) return chatFeed([])
  const messages = await timedChatBetween(dir, first.start, last.end)
  return chatFeed(
    messages.flatMap((m) => {
      const at = toOutputTime(m.offsetSeconds, kept)
      return at === null ? [] : [{ at: at + open, text: m.text }]
    }),
  )
}

async function signatureOf(project: ClipProject, run: RunDetail, clip: RunClip, kept: readonly Span[], dir: string): Promise<Signature> {
  // Cinema draws its own chrome and chat strip: it keeps only the hook and the peak.
  const minimal = project.preset === 'cinema'
  const chat = minimal ? [] : chatCards(await chatBetween(dir, clip.peakAt, clip.peakAt + CHAT_WINDOW_SECONDS))
  // A cold open repeats the moment first: the peak, the chat and the clock follow the clip proper.
  const { open, body } = bodyTimeline(project)
  const feed = minimal ? undefined : await feedOf(dir, body, open)
  return {
    hook: hookText(clip.caption),
    peakSeconds: bodyOutputTime(project, clip.peakAt),
    heat: minimal ? [] : heatInSpans(run.buckets, run.bucketSeconds, kept),
    hookSlot: project.finish.hookSlot,
    game: gameBoxOf(project.layers),
    chat,
    feed,
    clockStart: body[0] ? body[0].start - open : null,
    loop: project.finish.loop,
    minimal,
    seamSeconds: open > 0 ? open : null,
  }
}

/** The ASS script for karaoke, signature and editor texts; null when the project burns in nothing. */
async function assScript(project: ClipProject, run: RunDetail, clip: RunClip, source: string, deps: RenderDeps, dir: string): Promise<string | null> {
  const { finish } = project
  const layers = layerLines(project)
  if (!finish.subtitles && !finish.signature && layers.length === 0) return null
  const kept = keptSpansOf(project)
  const cues = finish.subtitles ? await captionCues(source, kept, clip, deps) : []
  const framed = finish.subtitles || finish.signature
  const signature = finish.signature ? await signatureOf(project, run, clip, kept, dir) : undefined
  return buildAss(cues, { durationSeconds: framed ? outputDuration(project) : undefined, signature, layers, emphasisSeconds: emphasisTimes(project) })
}

/** Renders the project over the clip's final file, replacing it only on success. */
export async function renderProject(root: string, id: string, rank: number, input: unknown, deps: RenderDeps): Promise<RunClip> {
  const dir = runDir(root, id)
  const { run, clip } = await clipOf(root, id, rank)
  if (!clip.file) throw new HttpError(409, `Clip ${rank} was never cut, nothing to render`)
  const project = validateProject(input, clip)
  if (project.finish.subtitles && !deps.subtitles) {
    throw new HttpError(503, 'Subtitles unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  }

  const source = await ensureSource(dir, clip, clip.file)
  const tmp = join(dir, `${clip.file.replace(/\.mp4$/, '')}.render-${randomUUID().slice(0, 8)}.mp4`)
  let assPath: string | undefined
  try {
    const script = await assScript(project, run, clip, source, deps, dir)
    if (script !== null) {
      assPath = subtitleScriptPath()
      await writeFile(assPath, script)
    }
    const peak = bodyOutputTime(project, clip.peakAt) ?? undefined
    await deps.run(deps.ffmpeg, projectArgs(source, project, tmp, { subtitlesPath: assPath, peakSeconds: peak, emphasisSeconds: emphasisTimes(project), sounds: cueTimes(project) }))
    await rename(tmp, join(dir, clip.file))
  } catch (error: unknown) {
    await rm(tmp, { force: true })
    throw error
  } finally {
    if (assPath) await rm(assPath, { force: true })
  }
  // The legacy clip record keeps the extent and its gaps; a reordered edit lives only in the project.
  const extent = extentOf(project)
  return updateClipEdit(root, id, rank, {
    layout: legacyLayoutOf(project, clip),
    start: extent.start,
    end: extent.end,
    subtitles: project.finish.subtitles,
    cuts: gapsOf(project),
  })
}

/** One JPEG of the project at an output second; texts and karaoke are drawn by the editor, not here. */
export async function previewProject(
  root: string,
  id: string,
  rank: number,
  request: ProjectPreviewRequest,
  deps: Pick<RenderDeps, 'run' | 'ffmpeg'>,
): Promise<Buffer> {
  const { clip } = await clipOf(root, id, rank)
  if (!clip.sourceFile) throw new HttpError(409, `Clip ${rank} was never cut, nothing to preview`)
  const project = validateProject(request.project, clip)
  const source = join(runDir(root, id), clip.sourceFile)
  await access(source).catch(() => {
    throw new HttpError(409, `The source video of clip ${rank} is missing, nothing to preview`)
  })
  const output = join(tmpdir(), `picco-preview-${randomUUID()}.jpg`)
  try {
    await deps.run(deps.ffmpeg, projectPreviewArgs(source, project, output, request.at))
    return await readFile(output)
  } finally {
    await rm(output, { force: true })
  }
}
