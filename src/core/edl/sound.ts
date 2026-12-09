/**
 * Sound design (spec 2026-12-09 suono-8bit, after M6): 8-bit sounds by role, sparse and varied. The cold open
 * seam rises, the emphasis hits, and the other shot changes get a cut sound only where the output has room,
 * rotating four variants so no two in a row match. The cues live in the EDL on the VOD clock, so they follow
 * the edit; the render places them on the output. Pure.
 */
import { coldOpenOf } from './cold-open.ts'
import { bodyOutputTime } from './rhythm.ts'
import type { ClipProject, Sound, SoundCue } from './types.ts'

/** The shot-change sounds, in the order they take turns. */
export const CUT_SOUNDS = ['whoosh', 'zip', 'blip', 'sweep'] as const satisfies readonly Sound[]

/** How close two sounds may play on the output: closer, a run of cuts turns into a ticking. */
export const MIN_CUE_GAP_SECONDS = 2.5

/** How long before its moment each sound starts: cut blips land on the cut, the rise resolves on the seam. */
export const SOUND_LEAD_SECONDS: Readonly<Record<Sound, number>> = {
  whoosh: 0.04,
  zip: 0.04,
  blip: 0.02,
  sweep: 0.04,
  rise: 0.24,
  impact: 0,
}
const JOIN_EPSILON = 1e-3

const round3 = (value: number): number => Math.round(value * 1000) / 1000

type Role = 'impact' | 'rise' | 'cut'
/** Which role claims its moment first when two would play too close together. */
const ROLE_PRIORITY: Readonly<Record<Role, number>> = { impact: 0, rise: 1, cut: 2 }

interface Candidate {
  readonly at: number
  readonly role: Role
  /** Seconds into the output. */
  readonly t: number
}

/** VOD start of every segment that opens a new shot, and whether it is the seam after a cold open. */
function shotChanges(project: ClipProject): { readonly at: number; readonly seam: boolean }[] {
  const seam = coldOpenOf(project) ? 1 : -1
  return project.segments.flatMap((segment, i) => {
    const previous = project.segments[i - 1]
    if (!previous) return []
    const isSeam = i === seam
    const jumps = isSeam || Math.abs(segment.source.start - previous.source.end) > JOIN_EPSILON
    return jumps ? [{ at: segment.source.start, seam: isSeam }] : []
  })
}

/** Only what plays: a moment the edit cuts out would be counted but never heard. */
function candidates(project: ClipProject): Candidate[] {
  const moments: { readonly at: number; readonly role: Role }[] = [
    ...shotChanges(project).map(({ at, seam }) => ({ at, role: seam ? ('rise' as const) : ('cut' as const) })),
    ...(project.emphases ?? []).map((at) => ({ at, role: 'impact' as const })),
  ]
  return moments.flatMap((moment) => {
    const t = bodyOutputTime(project, moment.at)
    return t === null ? [] : [{ ...moment, t }]
  })
}

/** The candidates that keep their sound: by priority, then time, each one clear of those already kept. */
function sparse(all: readonly Candidate[]): Candidate[] {
  const byClaim = [...all].sort((a, b) => ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role] || a.t - b.t)
  return byClaim
    .reduce<Candidate[]>((kept, next) => (kept.every((k) => Math.abs(k.t - next.t) >= MIN_CUE_GAP_SECONDS) ? [...kept, next] : kept), [])
    .sort((a, b) => a.t - b.t)
}

/** The default sound design of the edit, in time order on the output. */
export function proposeCues(project: ClipProject): SoundCue[] {
  const kept = sparse(candidates(project))
  const cutIndex = (i: number): number => kept.slice(0, i).filter((c) => c.role === 'cut').length
  return kept.map(({ at, role }, i): SoundCue => ({
    at,
    sound: role === 'cut' ? (CUT_SOUNDS[cutIndex(i) % CUT_SOUNDS.length] as Sound) : role,
  }))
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
