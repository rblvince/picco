/**
 * The house style (spec 2026-12-09 S1): the one recipe every approved clip is edited with, so approving is
 * enough. It composes the editor's own steps in a fixed order: framing, «Sgrossa», loop tail, cold open,
 * emphasis on the moment, finish switches, sound. Pure: the same clip always gets the same edit.
 */
import { proposeColdOpen, withColdOpen } from './cold-open.ts'
import { withLoopTail } from './loop.ts'
import { applyPreset, type PresetContext } from './presets.ts'
import { bodyOutputTime, withEmphasis } from './rhythm.ts'
import { applyRoughCut, DEFAULT_ROUGH_TUNING, proposeRoughCut, type RoughInput, type RoughTuning } from './rough.ts'
import { proposeCues, withCues } from './sound.ts'
import type { ClipProject } from './types.ts'

export interface HouseInput {
  /** Facecam, chat peak and heat: what the framing preset reads. */
  readonly preset: PresetContext
  /** The clip's speech and reaction; null when it was not transcribed (no cuts, no cold open). */
  readonly rough: RoughInput | null
  /** What «Sgrossa» has learned from the user's choices. */
  readonly tuning?: RoughTuning
}

/** Every clip leaves the same way: captions, signature, punch-in, zoom cuts, loop. */
const finished = (project: ClipProject): ClipProject => ({
  ...project,
  finish: { ...project.finish, subtitles: true, signature: true, punchIn: true, zoomCuts: true, loop: true },
})

function roughCut(project: ClipProject, rough: RoughInput, tuning: RoughTuning): ClipProject {
  const proposal = proposeRoughCut(project, rough, tuning)
  if (!proposal) return project
  const chosen = proposal.cuts.filter((cut) => !tuning.offByDefault.includes(cut.reason))
  return chosen.length === 0 ? project : applyRoughCut(project, chosen)
}

function coldOpen(project: ClipProject, rough: RoughInput): ClipProject {
  const span = proposeColdOpen(project, rough)
  return span ? withColdOpen(project, span) : project
}

/** The emphasis on the reaction (or the chat peak), when the edit still shows that moment. */
function emphasis(project: ClipProject, at: number | null): ClipProject {
  if (at === null || bodyOutputTime(project, at) === null) return project
  return withEmphasis(project, at)
}

export function houseProject(base: ClipProject, input: HouseInput): ClipProject {
  const { rough, tuning = DEFAULT_ROUGH_TUNING } = input
  const framed = applyPreset(base, input.preset.cam ? 'split' : 'cinema', input.preset)
  const edited = rough ? coldOpen(withLoopTail(roughCut(framed, rough, tuning), rough.map.words), rough) : framed
  const moment = rough ? (rough.reactionAt ?? rough.peakAt) : input.preset.peakAt
  const emphasised = finished(emphasis(edited, moment))
  return withCues(emphasised, proposeCues(emphasised))
}
