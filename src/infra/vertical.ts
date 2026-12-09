import { fileURLToPath } from 'node:url'
import { FRAME_H, FRAME_W } from '../core/ass.ts'
import type { Span } from '../core/cuts.ts'
import { compileVideo, renderFps } from '../core/edl/compile.ts'
import { keptSpansOf, OUTPUT_FRAME, outputDuration, stillAt } from '../core/edl/evaluate.ts'
import { bodyTimeline } from '../core/edl/cold-open.ts'
import { focusPoint, zoomSteps, type ZoomStep } from '../core/edl/rhythm.ts'
import { extentOf, isChronological } from '../core/edl/segments.ts'
import type { PlacedSound } from '../core/edl/sound.ts'
import type { Appearance } from '../core/mascot.ts'
import { mascotChain, mascotInputs } from './mascot-overlay.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { soundInputs, soundMixGraph } from './sound-mix.ts'

export { sfxPath } from './sound-mix.ts'
/** A rectangle expressed as fractions (0–1) of the source frame. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type Layout =
  | { readonly kind: 'blur' }
  | { readonly kind: 'blurzoom' }
  | { readonly kind: 'crop' }
  | { readonly kind: 'zoom' }
  | { readonly kind: 'facecam'; readonly cam: Region }
  | { readonly kind: 'pip'; readonly cam: Region }
  | { readonly kind: 'reaction'; readonly cam: Region }

/** Layouts that need the facecam region. */
export const CAM_LAYOUTS = ['facecam', 'pip', 'reaction'] as const
const PLAIN_LAYOUTS = ['blur', 'blurzoom', 'crop', 'zoom'] as const
type CamKind = (typeof CAM_LAYOUTS)[number]
type PlainKind = (typeof PLAIN_LAYOUTS)[number]
const isCamKind = (kind: string): kind is CamKind => (CAM_LAYOUTS as readonly string[]).includes(kind)
export const isPlainKind = (kind: string): kind is PlainKind => (PLAIN_LAYOUTS as readonly string[]).includes(kind)

const FRACTION_PATTERN = /^\d*\.?\d+$/
const EPSILON = 1e-9

function invalidRegion(input: string, reason: string): Error {
  return new Error(`Invalid facecam region "${input}": ${reason}. Expected x,y,w,h as fractions, e.g. 0.7,0.05,0.25,0.3`)
}

export function parseRegion(input: string): Region {
  const parts = input.split(',').map((part) => part.trim())
  if (parts.length !== 4 || !parts.every((part) => FRACTION_PATTERN.test(part))) {
    throw invalidRegion(input, 'need four non-negative numbers')
  }
  const [x, y, width, height] = parts.map(Number) as [number, number, number, number]
  if (width <= 0 || height <= 0) throw invalidRegion(input, 'width and height must be positive')
  if (x + width > 1 + EPSILON || y + height > 1 + EPSILON) {
    throw invalidRegion(input, 'region must fit inside the frame')
  }
  return { x, y, width, height }
}

/** Resolves CLI flags to a layout; `null` means "keep the horizontal clip". */
export function parseLayout(kind: string | undefined, region: string | undefined): Layout | null {
  const resolved = kind ?? (region ? 'facecam' : 'blur')
  if (resolved === 'none') return null
  if (isPlainKind(resolved)) return { kind: resolved }
  if (isCamKind(resolved)) {
    if (!region) throw new Error(`The ${resolved} layout needs --facecam x,y,w,h`)
    return { kind: resolved, cam: parseRegion(region) }
  }
  throw new Error(`Unknown layout "${resolved}". Use ${[...PLAIN_LAYOUTS, ...CAM_LAYOUTS].join(', ')} or none`)
}

/** Characters allowed in a subtitle path: anything else could escape the quoted filter argument. */
const SAFE_SUBTITLE_PATH = /^[\w./ -]+$/

export const isSafeSubtitlePath = (path: string): boolean => SAFE_SUBTITLE_PATH.test(path)

/** The brand fonts the signature and captions use, vendored with the app. */
const FONTS_DIR = fileURLToPath(new URL('../../assets/fonts', import.meta.url))

function subtitleFilter(path: string): string {
  if (!isSafeSubtitlePath(path)) throw new Error(`Unsafe subtitle path "${path}": use letters, digits, / . _ - only`)
  // An install path ffmpeg cannot carry falls back to the system fonts rather than failing the render.
  const fonts = isSafeSubtitlePath(FONTS_DIR) ? `:fontsdir='${FONTS_DIR}'` : ''
  return `ass=filename='${path}'${fonts}`
}

/** Punch-in at the chat peak: +10 %, eased in over 0.25 s, held for half a second, eased back out over 0.6 s. */
const PUNCH_ZOOM = 0.1
const PUNCH_IN_SECONDS = 0.25
const PUNCH_HOLD_SECONDS = 0.5
const PUNCH_OUT_SECONDS = 0.6
/** Slow push through each shot: +1.2 % a second, at most +8 %; the next shot starts wide again. */
const PUSH_PER_SECOND = 0.012
const PUSH_MAX = 0.08
const assertTime = (seconds: number, what: string): void => {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`Invalid ${what} time "${seconds}"`)
}

/** Clip time inside the scale filter: fps comes first, so the frame number over the rate is the clip time. */
const clipTime = (fps: number): string => `n/${fps}`

/** Smoothstep of a 0–1 ramp: no jolt where a move starts or stops. */
const ease = (ramp: string): string => `(${ramp})*(${ramp})*(3-2*(${ramp}))`

/** 0 → 1 → 0 around a punch at `at`: eased in, held, eased out. */
function punchBump(at: number, t: string): string {
  const p = at.toFixed(3)
  const rise = ease(`min(1,max(0,(${t}-${p})/${PUNCH_IN_SECONDS}))`)
  const fall = ease(`min(1,max(0,1-(${t}-${p}-${PUNCH_IN_SECONDS + PUNCH_HOLD_SECONDS})/${PUNCH_OUT_SECONDS}))`)
  return `${rise}*${fall}`
}

/** Seconds since the current shot began: the latest jump reached, the clip start before the first. */
const shotTime = (steps: readonly ZoomStep[], t: string): string =>
  steps.reduce((held, step) => `if(gte(${t},${step.at.toFixed(3)}),${t}-${step.at.toFixed(3)},${held})`, t)

const pushZoom = (steps: readonly ZoomStep[], t: string): string => `1+min(${PUSH_MAX},${PUSH_PER_SECOND}*(${shotTime(steps, t)}))`

/** Crop offset that keeps `focus` (output px) in frame, clamped to the scaled picture; the plain centre stays centred. */
function cropAxis(focus: number, frame: number, size: 'iw' | 'ih', shake: string | null): string {
  const centred = Math.abs(focus - frame / 2) < 0.5
  const offset = centred ? `(${size}-${frame})/2` : `${Math.round(focus)}*${size}/${frame}-${frame / 2}`
  if (!shake) return centred ? `'${offset}'` : `'max(0,min(${size}-${frame},${offset}))'`
  return `'max(0,min(${size}-${frame},${offset}+${shake}))'`
}

/**
 * The hit on the peak: a few frames of decaying shake. The picture zooms in a little meanwhile, so the shake
 * has room to move inside it; each axis swings at its own rate.
 */
const SHAKE = { seconds: 0.1, px: 14, zoom: 0.035, hzX: 27, hzY: 21 }

function shakeWindow(at: number, t: string): string {
  return `between(${t},${at.toFixed(3)},${(at + SHAKE.seconds).toFixed(3)})`
}

function shakeOffset(at: number, t: string, hz: number): string {
  const decay = `(1-(${t}-${at.toFixed(3)})/${SHAKE.seconds})`
  return `${shakeWindow(at, t)}*${SHAKE.px}*${decay}*sin(2*PI*${hz}*(${t}-${at.toFixed(3)})+1)`
}

interface Motion {
  /** Output seconds of each punch-in (the chat peak, the emphases). */
  readonly punches: readonly number[]
  readonly steps: readonly ZoomStep[]
  /** The slow push through each shot (the zoom cuts switch). */
  readonly push: boolean
  readonly focus: { readonly x: number; readonly y: number }
  /** Output seconds of the hit on the peak; null keeps the picture still. */
  readonly shake: number | null
}

/**
 * Punch-ins and the slow push as a per-frame scale, then a crop back to 1080x1920. The scaler resamples the
 * whole picture each frame, so the zoom glides instead of stepping a pixel at a time as zoompan does.
 */
function motionFilter({ punches, steps, push, focus, shake }: Motion, fps: number): string {
  const t = clipTime(fps)
  const bumps = punches.map((at) => punchBump(at, t))
  const punch = bumps.length === 0 ? null : `1+${PUNCH_ZOOM}*${bumps.reduce((a, b) => `max(${a},${b})`)}`
  const base = push ? pushZoom(steps, t) : null
  const hit = shake === null ? null : `1+${SHAKE.zoom}*${shakeWindow(shake, t)}`
  const zoom = [base, punch, hit].filter((part): part is string => part !== null).map((part) => `(${part})`).join('*') || '1'
  const size = (frame: number): string => `'2*trunc(${frame}*(${zoom})/2)'`
  const shakeX = shake === null ? null : shakeOffset(shake, t, SHAKE.hzX)
  const shakeY = shake === null ? null : shakeOffset(shake, t, SHAKE.hzY)
  const crop = `${cropAxis(focus.x, FRAME_W, 'iw', shakeX)}:${cropAxis(focus.y, FRAME_H, 'ih', shakeY)}`
  return `fps=${fps},scale=w=${size(FRAME_W)}:h=${size(FRAME_H)}:eval=frame:flags=bicubic,crop=${FRAME_W}:${FRAME_H}:${crop}:exact=1`
}

/**
 * Loop ending: the last 0.35 s dissolve into the clip's first frame and the audio dips around the seam,
 * so TikTok's replay starts without a jump or a click.
 */
const LOOP_FADE_SECONDS = 0.35
const LOOP_MIN_SECONDS = 1
const AUDIO_FADE_IN_SECONDS = 0.08
const AUDIO_FADE_OUT_SECONDS = 0.3

function assertLoopDuration(duration: number): void {
  if (!Number.isFinite(duration) || duration < LOOP_MIN_SECONDS) throw new Error(`Invalid loop duration "${duration}"`)
}

/**
 * Ends the current chain: the head is split, its first frame held as a still and cross-faded in at the end.
 * The main branch is padded with its last frame, so a source a few frames short still gets the whole dissolve.
 */
function loopTail(duration: number, fps: number): string {
  assertLoopDuration(duration)
  const fade = LOOP_FADE_SECONDS.toFixed(3)
  const offset = (duration - LOOP_FADE_SECONDS).toFixed(3)
  return [
    `fps=${fps},settb=AVTB,split=2[loopmain][loopfirst]`,
    `[loopfirst]trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${fade}[loopstill]`,
    `[loopmain]tpad=stop_mode=clone:stop_duration=${fade}[loopbody]`,
    `[loopbody][loopstill]xfade=transition=fade:duration=${fade}:offset=${offset}`,
  ].join(';')
}

/** Audio fade at every join, so a cut never clicks: two frames (spec M1). */
const JOIN_FADE_FRAMES = 2

/** How the segments reach the concat: trims of one input, or one pre-trimmed input each (reordered edits). */
type Head =
  | { readonly kind: 'single' }
  | { readonly kind: 'shared'; readonly keep: readonly Span[]; readonly fade: number }
  | { readonly kind: 'inputs'; readonly durations: readonly number[]; readonly fade: number }

const joinFades = (i: number, count: number, duration: number, joinFade: number): string => {
  // Capped at half the segment, so the fades of a very short segment never overlap.
  const fade = Math.min(joinFade, duration / 2)
  const steps = [
    ...(i > 0 ? [`afade=t=in:d=${fade.toFixed(3)}`] : []),
    ...(i < count - 1 ? [`afade=t=out:st=${Math.max(0, duration - fade).toFixed(3)}:d=${fade.toFixed(3)}`] : []),
  ]
  return steps.length > 0 ? `,${steps.join(',')}` : ''
}

/**
 * Trims every segment of video and audio and joins them, in playback order, into [cutv][cuta].
 * A chronological edit trims one input (`keep` in input seconds); a reordered one gets an input each,
 * so ffmpeg never buffers ahead to reach a later moment.
 */
function concatHead(head: Exclude<Head, { kind: 'single' }>): string {
  const range = ({ start, end }: Span): string => `start=${start.toFixed(3)}:end=${end.toFixed(3)}`
  const count = head.kind === 'shared' ? head.keep.length : head.durations.length
  const parts = Array.from({ length: count }, (_, i) => {
    if (head.kind === 'shared') {
      const span = head.keep[i] as Span
      return [
        `[0:v]trim=${range(span)},setpts=PTS-STARTPTS[k${i}v]`,
        `[0:a]atrim=${range(span)},asetpts=PTS-STARTPTS${joinFades(i, count, span.end - span.start, head.fade)}[k${i}a]`,
      ]
    }
    const duration = head.durations[i] as number
    // Input -t stops on a packet boundary: trim again here so audio and video end on the same frame.
    const exact = `duration=${duration.toFixed(3)}`
    return [
      `[${i}:v]trim=${exact},setpts=PTS-STARTPTS[k${i}v]`,
      `[${i}:a]atrim=${exact},asetpts=PTS-STARTPTS${joinFades(i, count, duration, head.fade)}[k${i}a]`,
    ]
  }).flat()
  const inputs = Array.from({ length: count }, (_, i) => `[k${i}v][k${i}a]`).join('')
  return [...parts, `${inputs}concat=n=${count}:v=1:a=1[cutv][cuta]`].join(';')
}

function headOf(project: ClipProject): Head {
  const { segments, source } = project
  if (segments.length < 2) return { kind: 'single' }
  const fade = JOIN_FADE_FRAMES / source.fps
  if (!isChronological(project)) return { kind: 'inputs', durations: segments.map((s) => s.source.end - s.source.start), fade }
  const origin = extentOf(project).start
  return { kind: 'shared', keep: segments.map((s) => ({ start: s.source.start - origin, end: s.source.end - origin })), fade }
}

/** The input flags: the extent once, or each segment of a reordered edit on its own. */
function headInputs(inputPath: string, project: ClipProject, head: Head, followed: boolean): string[] {
  const { source } = project
  if (head.kind === 'inputs') {
    // Input-side -t: after -i it would bind to the next input (and the last one to the output).
    return project.segments.flatMap((s) => [
      '-ss',
      (s.source.start - source.start).toFixed(3),
      '-t',
      (s.source.end - s.source.start).toFixed(3),
      '-i',
      inputPath,
    ])
  }
  const extent = extentOf(project)
  return trimInput(inputPath, { offset: extent.start - source.start, duration: extent.end - extent.start }, followed)
}

/** Loudness for TikTok, plus the fades around the loop seam when the clip loops. */
function audioFilter(loopDuration: number | undefined): string {
  if (loopDuration === undefined) return LOUDNORM
  assertLoopDuration(loopDuration)
  const fadeOutAt = (loopDuration - AUDIO_FADE_OUT_SECONDS).toFixed(3)
  return `${LOUDNORM},afade=t=in:d=${AUDIO_FADE_IN_SECONDS.toFixed(3)},afade=t=out:st=${fadeOutAt}:d=${AUDIO_FADE_OUT_SECONDS.toFixed(3)}`
}

/** A sub-range of the input, in seconds from its start. */
interface Trim {
  readonly offset: number
  readonly duration: number
}

/**
 * Seek and trim. With inputs following (the sounds) the -t goes input-side, or it would bind to the next one;
 * alone it stays output-side, the args every existing project has always rendered with (spec §5 parity).
 */
function trimInput(inputPath: string, trim: Trim, followed: boolean): string[] {
  const seek = ['-ss', trim.offset.toFixed(3)]
  const length = ['-t', trim.duration.toFixed(3)]
  return followed ? [...seek, ...length, '-i', inputPath] : [...seek, '-i', inputPath, ...length]
}

/** TikTok plays around -14 LUFS: quiet streams get louder, shouting gets tamed, peaks stay below -1.5 dBTP. */
const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11'

const PREVIEW_QUALITY = '4'
const ENCODE_VIDEO: readonly string[] = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20']
const ENCODE_AUDIO: readonly string[] = ['-ar', '48000', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']

/** Finishing touches the project leaves to the caller: they depend on the run (chat peak) and on a temp file. */
export interface ProjectExtras {
  /** ASS script (karaoke, signature, editor texts and shapes), burned in last. */
  readonly subtitlesPath?: string
  /** Seconds into the edited clip of the chat peak; used only when the project asks for the punch-in. */
  readonly peakSeconds?: number
  /** Seconds into the edited clip of each emphasis (spec M5); always punched in. */
  readonly emphasisSeconds?: readonly number[]
  /** Sound effects placed on the edited clip (spec M6), mixed over the voice with light ducking. */
  readonly sounds?: readonly PlacedSound[]
  /** The Bulbo and its 8-bit effects (spec 2026-12-09 "mascotte"), overlaid after the subtitles. */
  readonly mascot?: readonly Appearance[]
}

function motionOf(project: ClipProject, extras: ProjectExtras): Motion | null {
  if (extras.peakSeconds !== undefined) assertTime(extras.peakSeconds, 'peak')
  const emphases = extras.emphasisSeconds ?? []
  emphases.forEach((t) => assertTime(t, 'emphasis'))
  const peak = project.finish.punchIn && extras.peakSeconds !== undefined ? [extras.peakSeconds] : []
  const punches = [...peak, ...emphases]
  const push = project.finish.zoomCuts ?? false
  const shake = peak[0] ?? null
  return punches.length === 0 && !push ? null : { punches, steps: shotStarts(project), push, focus: focusPoint(project), shake }
}

/** Where each shot begins: the jump cuts, plus the hand-over from a cold open to the clip proper. */
function shotStarts(project: ClipProject): ZoomStep[] {
  const { open } = bodyTimeline(project)
  const steps = zoomSteps(project)
  return open > 0 ? [{ at: open, zoom: 1 }, ...steps].sort((a, b) => a.at - b.at) : steps
}

const GRAPH_TAIL = 'format=yuv420p[v]'

/** The compiled picture of a project, with its cuts joined first and its finishing touches before the tail. */
function projectFilter(project: ClipProject, head: Head, extras: ProjectExtras): string {
  const picture = head.kind === 'single' ? compileVideo(project) : `${concatHead(head)};${compileVideo(project, '[cutv]')}`
  const { finish } = project
  const motion = motionOf(project, extras)
  const fps = renderFps(project.source.fps)
  const steps = [
    ...(motion ? [motionFilter(motion, fps)] : []),
    ...(finish.loop ? [loopTail(outputDuration(project), fps)] : []),
    ...(extras.subtitlesPath === undefined ? [] : [subtitleFilter(extras.subtitlesPath)]),
  ]
  const graph = steps.length === 0 ? picture : `${picture.slice(0, -GRAPH_TAIL.length)}${steps.join(',')},${GRAPH_TAIL}`
  const mascot = extras.mascot ?? []
  if (mascot.length === 0) return graph
  const firstInput = headInputCount(project, head) + (extras.sounds ?? []).length
  return `${graph.slice(0, -'[v]'.length)}[base];${mascotChain(mascot, firstInput, '[base]', '[v]')}`
}

const gainFilter = ({ gainDb, muted }: ClipProject['audio']): string => (muted ? 'volume=0' : `volume=${gainDb.toFixed(2)}dB`)

/** Inputs before the sounds: one per segment for a reordered edit, else the one source. */
const headInputCount = (project: ClipProject, head: Head): number => (head.kind === 'inputs' ? project.segments.length : 1)

/** The audio part of the graph and where it is mapped from; null graph when ffmpeg filters it with -af. */
function audioPlan(project: ClipProject, head: Head, sounds: readonly PlacedSound[]): { readonly graph: string | null; readonly af: string | null } {
  const cut = head.kind !== 'single'
  const loop = project.finish.loop ? outputDuration(project) : undefined
  const chain = `${gainFilter(project.audio)},${audioFilter(loop)}`
  if (sounds.length > 0) {
    const main = `${cut ? '[cuta]' : '[0:a]'}${gainFilter(project.audio)}`
    return { graph: soundMixGraph(main, headInputCount(project, head), sounds, outputDuration(project), audioFilter(loop)), af: null }
  }
  return cut ? { graph: `[cuta]${chain}[a]`, af: null } : { graph: null, af: chain }
}

/** ffmpeg args that render an editor project from its horizontal source into the final 1080x1920 clip. */
export function projectArgs(inputPath: string, project: ClipProject, outputPath: string, extras: ProjectExtras = {}): string[] {
  const head = headOf(project)
  const sounds = extras.sounds ?? []
  const mascot = extras.mascot ?? []
  const video = projectFilter(project, head, extras)
  const audio = audioPlan(project, head, sounds)
  return [
    '-hide_banner',
    '-y',
    ...headInputs(inputPath, project, head, sounds.length > 0 || mascot.length > 0),
    ...soundInputs(sounds),
    ...mascotInputs(mascot, renderFps(project.source.fps)),
    '-filter_complex',
    audio.graph === null ? video : `${video};${audio.graph}`,
    '-map',
    '[v]',
    '-map',
    audio.graph === null ? '0:a?' : '[a]',
    ...ENCODE_VIDEO,
    ...(audio.af === null ? [] : ['-af', audio.af]),
    ...ENCODE_AUDIO,
    outputPath,
  ]
}

/** ffmpeg args for one JPEG of the project at `outputSeconds` into the edited clip (clamped inside it). */
export function projectPreviewArgs(inputPath: string, project: ClipProject, outputPath: string, outputSeconds: number): string[] {
  const at = Math.min(Math.max(outputSeconds, 0), outputDuration(project) - OUTPUT_FRAME)
  const frozen = stillAt(project, at)
  if (!frozen) throw new Error(`No frame at ${outputSeconds}s of the clip`)
  return [
    '-hide_banner',
    '-y',
    '-ss',
    (frozen.vod - project.source.start).toFixed(3),
    '-i',
    inputPath,
    '-filter_complex',
    compileVideo(frozen.project),
    '-map',
    '[v]',
    '-frames:v',
    '1',
    '-an',
    '-q:v',
    PREVIEW_QUALITY,
    outputPath,
  ]
}
