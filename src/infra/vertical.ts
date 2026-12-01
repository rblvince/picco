import { FRAME_H, FRAME_W } from '../core/ass.ts'
import { shiftSpans, type Span } from '../core/cuts.ts'
import { compileVideo } from '../core/edl/compile.ts'
import { keptSpansOf, OUTPUT_FRAME, outputDuration, stillAt } from '../core/edl/evaluate.ts'
import type { ClipProject } from '../core/edl/types.ts'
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

const OUT_W = 1080
const OUT_H = 1920
/** Stacked layouts: camera height on top, gameplay fills the rest. */
const FACECAM_CAM_H = 768
const REACTION_CAM_H = 1152
/** blurzoom: the frame is enlarged to this width and cropped back to 1080, so the blurred bands get thinner. */
const BLURZOOM_W = 1404
/** zoom: steady frame rate, 1.5x working size against zoompan jitter, slow punch-in capped at +15%. */
const ZOOM_FPS = 30
const ZOOM_WORK_W = 1620
const ZOOM_WORK_H = 2880
const ZOOM_STEP = 0.00015
const ZOOM_MAX = 1.15
/** pip: camera width, white frame and position below TikTok's top bar. */
const PIP_CAM_W = 460
const PIP_BORDER = 6
const PIP_X = 48
const PIP_Y = 170
/** The blurred background is rendered small and scaled up: same look, far cheaper. */
const BLUR_W = 270
const BLUR_H = 480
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

const f4 = (value: number): string => value.toFixed(4)

/** Center crop of the widest strip with the given aspect ratio that fits the frame. */
const centerCrop = (aspectW: number, aspectH: number): string =>
  `crop=w='min(iw,ih*${aspectW}/${aspectH})':h='min(ih,iw*${aspectH}/${aspectW})'`

/** Characters allowed in a subtitle path: anything else could escape the quoted filter argument. */
const SAFE_SUBTITLE_PATH = /^[\w./ -]+$/
const LAYOUT_TAIL = ',format=yuv420p[v]'

export const isSafeSubtitlePath = (path: string): boolean => SAFE_SUBTITLE_PATH.test(path)

function subtitleFilter(path: string): string {
  if (!isSafeSubtitlePath(path)) throw new Error(`Unsafe subtitle path "${path}": use letters, digits, / . _ - only`)
  return `ass=filename='${path}'`
}

/** Punch-in at the chat peak: +8% in 0.12 s, held for half a second, eased back out over 0.5 s. */
const PUNCH_ZOOM = 0.08
const PUNCH_IN_SECONDS = 0.12
const PUNCH_HOLD_SECONDS = 0.5
const PUNCH_OUT_SECONDS = 0.5
/** The punch-in and the loop both work frame by frame at a steady rate. */
const EFFECT_FPS = 30

/**
 * zoompan keeps the 1080x1920 size while zooming. fps comes first, so the input frame number divided by
 * the frame rate is the clip time (`in` exists in every ffmpeg, unlike the newer `it`).
 */
function punchFilter(peakSeconds: number): string {
  if (!Number.isFinite(peakSeconds) || peakSeconds < 0) throw new Error(`Invalid peak time "${peakSeconds}"`)
  const p = peakSeconds.toFixed(3)
  const time = `in/${EFFECT_FPS}`
  const rise = `min(1,max(0,(${time}-${p})/${PUNCH_IN_SECONDS}))`
  const fall = `min(1,max(0,1-(${time}-${p}-${PUNCH_IN_SECONDS + PUNCH_HOLD_SECONDS})/${PUNCH_OUT_SECONDS}))`
  const zoom = `1+${PUNCH_ZOOM}*${rise}*${fall}`
  return `fps=${EFFECT_FPS},zoompan=z='${zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${FRAME_W}x${FRAME_H}:fps=${EFFECT_FPS}`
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
function loopTail(duration: number): string {
  assertLoopDuration(duration)
  const fade = LOOP_FADE_SECONDS.toFixed(3)
  const offset = (duration - LOOP_FADE_SECONDS).toFixed(3)
  return [
    `fps=${EFFECT_FPS},settb=AVTB,split=2[loopmain][loopfirst]`,
    `[loopfirst]trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${fade}[loopstill]`,
    `[loopmain]tpad=stop_mode=clone:stop_duration=${fade}[loopbody]`,
    `[loopbody][loopstill]xfade=transition=fade:duration=${fade}:offset=${offset}`,
  ].join(';')
}

/** Optional finishing touches burned onto the layout, in this order: punch-in, loop, subtitles. */
export interface VerticalExtras {
  /** ASS script burned in last, so the signature and captions stay steady. */
  readonly subtitlesPath?: string
  /** Seconds into the rendered clip of the chat peak. */
  readonly peakSeconds?: number
  /** Length of the rendered clip in seconds; when set, the ending loops back to the start. */
  readonly loopDuration?: number
  /** Parts of the (trimmed) input to keep, in seconds from its start; empty or missing keeps it all. */
  readonly keep?: readonly Span[]
}

const hasCuts = (keep: readonly Span[] | undefined): keep is readonly Span[] => keep !== undefined && keep.length > 0

/** Trims every kept part of video and audio and joins them into [cutv][cuta]. */
function concatHead(keep: readonly Span[]): string {
  const range = ({ start, end }: Span): string => `start=${start.toFixed(3)}:end=${end.toFixed(3)}`
  const parts = keep.flatMap((span, i) => [
    `[0:v]trim=${range(span)},setpts=PTS-STARTPTS[k${i}v]`,
    `[0:a]atrim=${range(span)},asetpts=PTS-STARTPTS[k${i}a]`,
  ])
  const inputs = keep.map((_, i) => `[k${i}v][k${i}a]`).join('')
  return [...parts, `${inputs}concat=n=${keep.length}:v=1:a=1[cutv][cuta]`].join(';')
}

export function verticalFilter(layout: Layout, extras: VerticalExtras = {}): string {
  const { subtitlesPath, peakSeconds, loopDuration, keep } = extras
  const graph = hasCuts(keep) ? `${concatHead(keep)};${layoutFilter(layout).replaceAll('[0:v]', '[cutv]')}` : layoutFilter(layout)
  const steps = [
    ...(peakSeconds === undefined ? [] : [punchFilter(peakSeconds)]),
    ...(loopDuration === undefined ? [] : [loopTail(loopDuration)]),
    ...(subtitlesPath === undefined ? [] : [subtitleFilter(subtitlesPath)]),
  ]
  if (steps.length === 0) return graph
  return `${graph.slice(0, -LAYOUT_TAIL.length)},${steps.join(',')}${LAYOUT_TAIL}`
}

/** Loudness for TikTok, plus the fades around the loop seam when the clip loops. */
function audioFilter(loopDuration: number | undefined): string {
  if (loopDuration === undefined) return LOUDNORM
  assertLoopDuration(loopDuration)
  const fadeOutAt = (loopDuration - AUDIO_FADE_OUT_SECONDS).toFixed(3)
  return `${LOUDNORM},afade=t=in:d=${AUDIO_FADE_IN_SECONDS.toFixed(3)},afade=t=out:st=${fadeOutAt}:d=${AUDIO_FADE_OUT_SECONDS.toFixed(3)}`
}

const regionCrop = ({ x, y, width, height }: Region): string =>
  `crop=w=iw*${f4(width)}:h=ih*${f4(height)}:x=iw*${f4(x)}:y=ih*${f4(y)}`

/** Blurred fill background with the frame on top; `foreground` sizes the frame. */
const blurredBackdrop = (foreground: string): string =>
  [
    '[0:v]split=2[bg][fg]',
    `[bg]scale=${BLUR_W}:${BLUR_H}:force_original_aspect_ratio=increase,crop=${BLUR_W}:${BLUR_H},boxblur=10:2,scale=${OUT_W}:${OUT_H},setsar=1[bgb]`,
    `[fg]${foreground},setsar=1[fgs]`,
    '[bgb][fgs]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]',
  ].join(';')

/** Camera region on top at `camH`, centre-cropped gameplay below. */
function stacked(cam: Region, camH: number): string {
  const gameH = OUT_H - camH
  return [
    '[0:v]split=2[c][g]',
    `[c]${regionCrop(cam)},scale=${OUT_W}:${camH}:force_original_aspect_ratio=increase,crop=${OUT_W}:${camH},setsar=1[cam]`,
    `[g]${centerCrop(OUT_W, gameH)},scale=${OUT_W}:${gameH},setsar=1[game]`,
    '[cam][game]vstack=inputs=2,format=yuv420p[v]',
  ].join(';')
}

const zoomFilter = (): string =>
  [
    `[0:v]fps=${ZOOM_FPS},${centerCrop(9, 16)},scale=${ZOOM_WORK_W}:${ZOOM_WORK_H},setsar=1`,
    `zoompan=z='min(1+${ZOOM_STEP}*on,${ZOOM_MAX})':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${OUT_W}x${OUT_H}:fps=${ZOOM_FPS}`,
    'format=yuv420p[v]',
  ].join(',')

const pipFilter = (cam: Region): string =>
  [
    '[0:v]split=2[c][g]',
    `[g]${centerCrop(9, 16)},scale=${OUT_W}:${OUT_H},setsar=1[game]`,
    `[c]${regionCrop(cam)},scale=${PIP_CAM_W}:-2,pad=iw+${2 * PIP_BORDER}:ih+${2 * PIP_BORDER}:${PIP_BORDER}:${PIP_BORDER}:color=white,setsar=1[cam]`,
    `[game][cam]overlay=${PIP_X}:${PIP_Y},format=yuv420p[v]`,
  ].join(';')

function layoutFilter(layout: Layout): string {
  switch (layout.kind) {
    case 'blur':
      return blurredBackdrop(`scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=decrease`)
    case 'blurzoom':
      return blurredBackdrop(`scale=${BLURZOOM_W}:-2,crop=${OUT_W}:ih`)
    case 'crop':
      return `[0:v]${centerCrop(9, 16)},scale=${OUT_W}:${OUT_H},setsar=1,format=yuv420p[v]`
    case 'zoom':
      return zoomFilter()
    case 'facecam':
      return stacked(layout.cam, FACECAM_CAM_H)
    case 'reaction':
      return stacked(layout.cam, REACTION_CAM_H)
    case 'pip':
      return pipFilter(layout.cam)
  }
}

/** A sub-range of the input, in seconds from its start. */
export interface Trim {
  readonly offset: number
  readonly duration: number
}

const trimInput = (inputPath: string, trim: Trim | undefined): string[] =>
  trim
    ? ['-ss', trim.offset.toFixed(3), '-i', inputPath, '-t', trim.duration.toFixed(3)]
    : ['-i', inputPath]

/** TikTok plays around -14 LUFS: quiet streams get louder, shouting gets tamed, peaks stay below -1.5 dBTP. */
const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11'

const PREVIEW_QUALITY = '4'
const ENCODE_VIDEO: readonly string[] = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20']
const ENCODE_AUDIO: readonly string[] = ['-ar', '48000', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']

/** ffmpeg args for one 1080x1920 still of the layout at `atSeconds`: the format preview, in well under a second. */
export function previewArgs(inputPath: string, layout: Layout, outputPath: string, atSeconds: number): string[] {
  return [
    '-hide_banner',
    '-y',
    '-ss',
    atSeconds.toFixed(3),
    '-i',
    inputPath,
    '-filter_complex',
    verticalFilter(layout),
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

/** ffmpeg args that render a horizontal clip (optionally trimmed) into a 1080x1920 vertical one. */
export function verticalArgs(
  inputPath: string,
  layout: Layout,
  outputPath: string,
  trim?: Trim,
  extras: VerticalExtras = {},
): string[] {
  const cut = hasCuts(extras.keep)
  const video = verticalFilter(layout, extras)
  const audio = audioFilter(extras.loopDuration)
  return [
    '-hide_banner',
    '-y',
    ...trimInput(inputPath, trim),
    '-filter_complex',
    cut ? `${video};[cuta]${audio}[a]` : video,
    '-map',
    '[v]',
    '-map',
    cut ? '[a]' : '0:a?',
    ...ENCODE_VIDEO,
    ...(cut ? [] : ['-af', audio]),
    ...ENCODE_AUDIO,
    outputPath,
  ]
}

/** Finishing touches the project leaves to the caller: they depend on the run (chat peak) and on a temp file. */
export interface ProjectExtras {
  /** ASS script (karaoke, signature, editor texts and shapes), burned in last. */
  readonly subtitlesPath?: string
  /** Seconds into the edited clip of the chat peak; used only when the project asks for the punch-in. */
  readonly peakSeconds?: number
}

const GRAPH_TAIL = 'format=yuv420p[v]'

/** The compiled picture of a project, with its cuts joined first and its finishing touches before the tail. */
function projectFilter(project: ClipProject, keep: readonly Span[] | undefined, extras: ProjectExtras): string {
  const picture = hasCuts(keep) ? `${concatHead(keep)};${compileVideo(project, '[cutv]')}` : compileVideo(project)
  const { finish } = project
  const steps = [
    ...(finish.punchIn && extras.peakSeconds !== undefined ? [punchFilter(extras.peakSeconds)] : []),
    ...(finish.loop ? [loopTail(outputDuration(project))] : []),
    ...(extras.subtitlesPath === undefined ? [] : [subtitleFilter(extras.subtitlesPath)]),
  ]
  if (steps.length === 0) return picture
  return `${picture.slice(0, -GRAPH_TAIL.length)}${steps.join(',')},${GRAPH_TAIL}`
}

const gainFilter = ({ gainDb, muted }: ClipProject['audio']): string => (muted ? 'volume=0' : `volume=${gainDb.toFixed(2)}dB`)

/** ffmpeg args that render an editor project from its horizontal source into the final 1080x1920 clip. */
export function projectArgs(inputPath: string, project: ClipProject, outputPath: string, extras: ProjectExtras = {}): string[] {
  const { range, source } = project
  const keep = project.cuts.length > 0 ? shiftSpans(keptSpansOf(project), -range.start) : undefined
  const cut = hasCuts(keep)
  const video = projectFilter(project, keep, extras)
  const audio = `${gainFilter(project.audio)},${audioFilter(project.finish.loop ? outputDuration(project) : undefined)}`
  const trim = { offset: range.start - source.start, duration: range.end - range.start }
  return [
    '-hide_banner',
    '-y',
    ...trimInput(inputPath, trim),
    '-filter_complex',
    cut ? `${video};[cuta]${audio}[a]` : video,
    '-map',
    '[v]',
    '-map',
    cut ? '[a]' : '0:a?',
    ...ENCODE_VIDEO,
    ...(cut ? [] : ['-af', audio]),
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
