/**
 * Sound design (spec M6): a whoosh on every shot change, an impact on every emphasis. The cues live in
 * the EDL on the VOD clock, so they follow the edit; the render places them on the output. Pure.
 */
import { coldOpenOf } from './cold-open.ts'
import { bodyOutputTime } from './rhythm.ts'
import type { ClipProject, Sound, SoundCue } from './types.ts'

/** How long before its moment each sound starts: the whoosh peaks on the cut, the impact hits on it. */
export const SOUND_LEAD_SECONDS: Readonly<Record<Sound, number>> = { whoosh: 0.15, impact: 0 }
const JOIN_EPSILON = 1e-3

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** VOD start of every segment that opens a new shot: a jump cut, or the clip proper after a cold open. */
function shotChanges(project: ClipProject): number[] {
  const seam = coldOpenOf(project) ? 1 : -1
  return project.segments.flatMap((segment, i) => {
    const previous = project.segments[i - 1]
    if (!previous) return []
    const jumps = i === seam || Math.abs(segment.source.start - previous.source.end) > JOIN_EPSILON
    return jumps ? [segment.source.start] : []
  })
}

/** The default sound design of the edit, in time order on the output. */
export function proposeCues(project: ClipProject): SoundCue[] {
  const candidates: SoundCue[] = [
    ...shotChanges(project).map((at): SoundCue => ({ at, sound: 'whoosh' })),
    ...(project.emphases ?? []).map((at): SoundCue => ({ at, sound: 'impact' })),
  ]
  // Only what plays: an emphasis on a moment the edit cuts out would be counted but never heard.
  return candidates
    .flatMap((cue) => {
      const t = bodyOutputTime(project, cue.at)
      return t === null ? [] : [{ cue, t }]
    })
    .sort((a, b) => a.t - b.t)
    .map(({ cue }) => cue)
}

/** The edit with `cues` as its whole sound design, in one undoable step; an empty list removes it. */
export function withCues(project: ClipProject, cues: readonly SoundCue[]): ClipProject {
  const { cues: _dropped, ...audio } = project.audio
  return { ...project, audio: cues.length === 0 ? audio : { ...audio, cues: [...cues] } }
}

/** A sound placed on the output: when it starts, in seconds into the edited clip. */
export interface PlacedSound {
  readonly at: number
  readonly sound: Sound
}

/** Each cue on the output, started early by its lead and never before the clip; cut ones drop out. */
export function cueTimes(project: ClipProject): PlacedSound[] {
  return (project.audio.cues ?? [])
    .flatMap((cue) => {
      const t = bodyOutputTime(project, cue.at)
      return t === null ? [] : [{ at: round3(Math.max(0, t - SOUND_LEAD_SECONDS[cue.sound])), sound: cue.sound }]
    })
    .sort((a, b) => a.at - b.at)
    // The same sound twice at the same instant is one louder sound and one more ffmpeg input: keep one.
    .filter((placed, i, all) => i === 0 || placed.at !== all[i - 1]?.at || placed.sound !== all[i - 1]?.sound)
}
