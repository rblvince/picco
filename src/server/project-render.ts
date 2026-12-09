/**
 * Renders and previews an editor project (spec §9). The project arrives untrusted in the request body and is
 * validated against its clip; rendering never saves it, the editor does that with PUT …/project.
 */
import { randomUUID } from 'node:crypto'
import { access, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PICTURE_H } from '../core/chat-panel.ts'
import { chatFeed, chatRate, type TimedMessage } from '../core/chat-scene.ts'
import { shiftSpans, spanOffsets, type Span } from '../core/cuts.ts'
import { BADGE_AT, gameBoxOf } from '../core/diretta.ts'
import { bodyTimeline } from '../core/edl/cold-open.ts'
import { bodyOutputTime, emphasisTimes } from '../core/edl/rhythm.ts'
import { cueTimes } from '../core/edl/sound.ts'
import { layerLines } from '../core/edl/compileAss.ts'
import { keptSpansOf, outputDuration } from '../core/edl/evaluate.ts'
import { extentOf, gapsOf } from '../core/edl/segments.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { mascotTimeline, type Appearance } from '../core/mascot.ts'
import { hookText, stampCentre, type Signature } from '../core/signature.ts'
import { buildAss, groupCues, wordsInSpans, type Cue } from '../core/subtitles.ts'
import { isPlainKind, projectArgs, projectPreviewArgs, type Layout } from '../infra/vertical.ts'
import { transcribeClip } from '../infra/whisper.ts'
import { HttpError } from './errors.ts'
import { validateProject } from './projects.ts'
import { timedChatBetween } from './caption-writer.ts'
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

/** Layouts that leave the lower band to the chat panel (the picture stops at PICTURE_H). */
const PANEL_PRESETS: ReadonlySet<ClipProject['preset']> = new Set(['cinema', 'split'])
/** The panel takes a new line this often at most: fast enough to feel live, slow enough to read. */
const PANEL_EVERY = 0.35
/** The captions sit just above the bottom edge of the picture. */
const CAPTION_LIFT = 40
/** The stamp shows the reaction's count as it stands while the stamp is up. */
const REACTION_SECONDS = 1.2

const hasPanel = (project: ClipProject): boolean => PANEL_PRESETS.has(project.preset)

/** The chat written over each kept span, timed on the edited clip; a cold open replays its own stretch of chat. */
async function clipChat(dir: string, project: ClipProject): Promise<TimedMessage[]> {
  const spans = keptSpansOf(project)
  if (spans.length === 0) return []
  const from = Math.min(...spans.map((span) => span.start))
  const to = Math.max(...spans.map((span) => span.end))
  const messages = await timedChatBetween(dir, from, to)
  const offsets = spanOffsets(spans)
  return spans
    .flatMap((span, index) =>
      messages
        .filter((m) => m.offsetSeconds >= span.start && m.offsetSeconds < span.end)
        .map((m) => ({ at: (offsets[index] as number) + m.offsetSeconds - span.start, text: m.text, ...(m.user && { user: m.user }) })),
    )
    .sort((a, b) => a.at - b.at)
}

/**
 * The house signature (spec 2026-12-09): the hook, the peak stamp and, under a cinema or split picture, the
 * chat panel. The clock, the meter and the cards over the picture crowded the frame and fought the captions.
 */
function signatureOf(project: ClipProject, clip: RunClip, messages: readonly TimedMessage[], mascot: boolean): Signature {
  // A cold open repeats the moment first: the peak follows the clip proper.
  const { open } = bodyTimeline(project)
  const peakSeconds = bodyOutputTime(project, clip.peakAt)
  const feed = chatFeed(messages, PANEL_EVERY)
  const until = (peakSeconds ?? 0) + REACTION_SECONDS
  const count = feed.highlight?.steps.filter((step) => step.at <= until).at(-1)?.count ?? 0
  return {
    hook: hookText(clip.caption),
    peakSeconds,
    heat: [],
    hookSlot: project.finish.hookSlot,
    game: gameBoxOf(project.layers),
    loop: project.finish.loop,
    minimal: true,
    seamSeconds: open > 0 ? open : null,
    panel: hasPanel(project) ? { lines: feed.lines, rate: chatRate(messages, outputDuration(project)) } : null,
    reaction: feed.highlight && peakSeconds !== null && count >= 2 ? { text: feed.highlight.text, count } : null,
    mascot,
  }
}

/** The Bulbo's choreography (spec 2026-12-09 "mascotte"), only under a chat panel and with the signature on. */
function mascotOf(project: ClipProject, clip: RunClip, messages: readonly TimedMessage[]): Appearance[] {
  if (!project.finish.signature || !hasPanel(project)) return []
  const duration = outputDuration(project)
  return mascotTimeline({
    duration,
    peakSeconds: bodyOutputTime(project, clip.peakAt),
    rate: chatRate(messages, duration),
    stampAt: stampCentre(gameBoxOf(project.layers), true),
    badgeAt: BADGE_AT,
  })
}

/** The chat over the clip, read once, and the mascot it drives. */
interface ClipChat {
  readonly messages: readonly TimedMessage[]
  readonly mascot: readonly Appearance[]
}

/** The ASS script for karaoke, signature and editor texts; null when the project burns in nothing. */
async function assScript(project: ClipProject, clip: RunClip, source: string, deps: RenderDeps, chat: ClipChat): Promise<string | null> {
  const { finish } = project
  const layers = layerLines(project)
  if (!finish.subtitles && !finish.signature && layers.length === 0) return null
  const kept = keptSpansOf(project)
  const cues = finish.subtitles ? await captionCues(source, kept, clip, deps) : []
  const framed = finish.subtitles || finish.signature
  const signature = finish.signature ? signatureOf(project, clip, chat.messages, chat.mascot.length > 0) : undefined
  return buildAss(cues, {
    durationSeconds: framed ? outputDuration(project) : undefined,
    signature,
    layers,
    emphasisSeconds: emphasisTimes(project),
    captionBottom: hasPanel(project) ? PICTURE_H - CAPTION_LIFT : null,
  })
}

/** Renders the project over the clip's final file, replacing it only on success. */
export async function renderProject(root: string, id: string, rank: number, input: unknown, deps: RenderDeps): Promise<RunClip> {
  const dir = runDir(root, id)
  const { clip } = await clipOf(root, id, rank)
  if (!clip.file) throw new HttpError(409, `Clip ${rank} was never cut, nothing to render`)
  const project = validateProject(input, clip)
  if (project.finish.subtitles && !deps.subtitles) {
    throw new HttpError(503, 'Subtitles unavailable: install whisper-cpp and its model (see PICCO_WHISPER_MODEL)')
  }

  const source = await ensureSource(dir, clip, clip.file)
  const tmp = join(dir, `${clip.file.replace(/\.mp4$/, '')}.render-${randomUUID().slice(0, 8)}.mp4`)
  let assPath: string | undefined
  try {
    const messages = project.finish.signature && hasPanel(project) ? await clipChat(dir, project) : []
    const mascot = mascotOf(project, clip, messages)
    const script = await assScript(project, clip, source, deps, { messages, mascot })
    if (script !== null) {
      assPath = subtitleScriptPath()
      await writeFile(assPath, script)
    }
    const peak = bodyOutputTime(project, clip.peakAt) ?? undefined
    await deps.run(deps.ffmpeg, projectArgs(source, project, tmp, { subtitlesPath: assPath, peakSeconds: peak, emphasisSeconds: emphasisTimes(project), sounds: cueTimes(project), mascot }))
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
