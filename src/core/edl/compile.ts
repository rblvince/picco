/**
 * EDL → ffmpeg filtergraph for the picture layers (video and backdrop); texts and shapes go to the ASS
 * script. Pure. The input stream already runs on output time: the segments joined in playback order.
 * Only numbers formatted here ever reach the graph: no user string is written into it.
 */
import { spanOffsets } from '../cuts.ts'
import { fadesOf, keptSpansOf, outputAt, outputDuration, outputSpansOf, valueAt } from './evaluate.ts'
import type { Animatable, BackdropLayer, ClipProject, Ease, Keyframe, Layer, Region, Seconds, Span, VideoLayer } from './types.ts'

const OUT_W = 1080
const OUT_H = 1920
/** A source shot at 50 fps or more keeps 60 fps; anything slower is rendered at 30. */
const FLUID_FPS = 60
const PLAIN_FPS = 30
const FLUID_MIN_SOURCE_FPS = 50

/** The frame rate a clip is composed and rendered at. */
export const renderFps = (sourceFps: number): number => (sourceFps >= FLUID_MIN_SOURCE_FPS ? FLUID_FPS : PLAIN_FPS)
const BASE_COLOR = '0x121318'
const BORDER_COLORS = { white: 'white', yellow: '0xFFE01A' } as const
/** The blurred backdrop is rendered small and scaled up: same look, far cheaper. */
const BLUR_W = 270
const BLUR_H = 480
/** boxblur refuses a radius above half the chroma plane (480x270 → 67). */
const MAX_BLUR_RADIUS = 60
const INPUT_LABEL = /^\[[A-Za-z0-9_:]+\]$/

type Drawn = VideoLayer | BackdropLayer

/** A number for an ffmpeg expression; negatives in parentheses, so `a+-b` never appears. */
const num = (value: number): string => {
  const text = value.toFixed(4)
  return text.startsWith('-') ? `(${text})` : text
}

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)

function easeExpr(ease: Exclude<Ease, 'hold'>, u: string): string {
  switch (ease) {
    case 'linear':
      return u
    case 'easeIn':
      return `pow(${u},2)`
    case 'easeOut':
      return `(1-pow(1-${u},2))`
    case 'easeInOut':
      return `pow(${u},2)*(3-2*${u})`
  }
}

/** The curve governing VOD time `at` onwards, with `vod` the expression of the VOD time. */
function segmentExpr(keyframes: readonly Keyframe[], at: Seconds, vod: string): string {
  const index = keyframes.findIndex((kf, i) => at >= kf.t && at < (keyframes[i + 1]?.t ?? -Infinity))
  if (index < 0) return num(valueAt(keyframes, at))
  const from = keyframes[index] as Keyframe
  const to = keyframes[index + 1] as Keyframe
  if (from.ease === 'hold' || from.value === to.value) return num(from.value)
  const u = `clip((${vod}-${num(from.t)})/${num(to.t - from.t)},0,1)`
  return `${num(from.value)}+${num(to.value - from.value)}*${easeExpr(from.ease, u)}`
}

interface Piece {
  readonly until: Seconds
  readonly expr: string
}

/** One piece per stretch of output time between span edges and keyframes; equal neighbours merged. */
function pieces(project: ClipProject, keyframes: readonly Keyframe[]): Piece[] {
  const spans = keptSpansOf(project)
  const offsets = spanOffsets(spans)
  const all = spans.flatMap((span, i) => {
    const offset = offsets[i] as number
    const vod = `t+${num(span.start - offset)}`
    const edges = [span.start, ...keyframes.map((kf) => kf.t).filter((t) => t > span.start && t < span.end), span.end]
    return edges.slice(0, -1).map((at, j) => ({ until: offset + (edges[j + 1] as number) - span.start, expr: segmentExpr(keyframes, at, vod) }))
  })
  return all.filter((piece, i) => piece.expr !== all[i + 1]?.expr)
}

/** An animatable value as an ffmpeg expression of the output time t. */
export function animExpr(project: ClipProject, value: Animatable): string {
  if (typeof value === 'number') return num(value)
  const parts = pieces(project, value)
  const last = parts[parts.length - 1] as Piece
  return parts.slice(0, -1).reduceRight((rest, piece) => `if(lt(t,${num(piece.until)}),${piece.expr},${rest})`, last.expr)
}

/** Wrapped in parentheses when animated, so it composes safely with the operators around it. */
const term = (project: ClipProject, value: Animatable): string =>
  typeof value === 'number' ? num(value) : `(${animExpr(project, value)})`

const regionCrop = ({ x, y, width, height }: Region): string =>
  `crop=w=iw*${width.toFixed(4)}:h=ih*${height.toFixed(4)}:x=iw*${x.toFixed(4)}:y=ih*${y.toFixed(4)}`

function opacityFilters(spans: readonly Span[], opacity: Animatable): string[] {
  const constant = typeof opacity === 'number' ? opacity : opacity.length === 1 ? (opacity[0] as Keyframe).value : null
  if (constant !== null) return constant >= 1 ? [] : [`colorchannelmixer=aa=${num(constant)}`]
  const keyframes = opacity as readonly Keyframe[]
  const fades = fadesOf(spans, keyframes).map(
    (fade) => `fade=t=${fade.kind}:st=${fade.start.toFixed(4)}:d=${fade.duration.toFixed(4)}:alpha=1`,
  )
  if (fades.length === 0 && (keyframes[0] as Keyframe).value === 0) return ['colorchannelmixer=aa=0.0000']
  return fades
}

/**
 * Per-frame scale, then centred on a fixed transparent canvas sized for the peak scale: rotate and
 * overlay size themselves from the first frame, so everything after this must keep one frame size.
 */
function animatedScale(scale: string, width: number, height: number, keyframes: readonly Keyframe[]): string[] {
  const peak = Math.max(...keyframes.map((kf) => kf.value))
  return [
    `scale=w='max(2,trunc(iw*${scale}/2)*2)':h='max(2,trunc(ih*${scale}/2)*2)':eval=frame`,
    `pad=${even(width * peak)}:${even(height * peak)}:x='(ow-iw)/2':y='(oh-ih)/2':color=black@0:eval=frame`,
  ]
}

function videoChain(project: ClipProject, spans: readonly Span[], layer: VideoLayer): string {
  const { box, fit, border, transform } = layer
  const fixed = typeof transform.scale === 'number' ? transform.scale : 1
  const w = even(box.width * fixed)
  const h = even(box.height * fixed)
  const scale = term(project, transform.scale)
  const pad = border?.px ?? 0
  return [
    regionCrop(layer.crop),
    ...(fit === 'cover'
      ? [`scale=${w}:${h}:force_original_aspect_ratio=increase`, `crop=${w}:${h}`]
      : [`scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2`]),
    ...(border ? [`pad=iw+${2 * border.px}:ih+${2 * border.px}:${border.px}:${border.px}:color=${BORDER_COLORS[border.color]}`] : []),
    'format=rgba',
    ...opacityFilters(spans, transform.opacity),
    ...(typeof transform.scale === 'number' ? [] : animatedScale(scale, w + 2 * pad, h + 2 * pad, transform.scale)),
    ...(transform.rotation === 0
      ? []
      : [`rotate=a='${term(project, transform.rotation)}*PI/180':ow='hypot(iw,ih)':oh=ow:c=black@0`]),
    'setsar=1',
  ].join(',')
}

function backdropChain(layer: BackdropLayer): string {
  const radius = Math.min(Math.round(layer.blur), MAX_BLUR_RADIUS)
  return [
    regionCrop(layer.crop),
    `scale=${BLUR_W}:${BLUR_H}:force_original_aspect_ratio=increase`,
    `crop=${BLUR_W}:${BLUR_H}`,
    ...(radius > 0 ? [`boxblur=${radius}:2`] : []),
    `scale=${OUT_W}:${OUT_H}`,
    'setsar=1',
  ].join(',')
}

function overlayArgs(project: ClipProject, spans: readonly Span[], layer: Drawn): string {
  const position =
    layer.kind === 'video'
      ? `x='${term(project, layer.transform.x)}-w/2':y='${term(project, layer.transform.y)}-h/2'`
      : 'x=0:y=0'
  const visible = layer.visible
  if (!visible) return position
  // One window per showing: a repeated segment shows the layer again.
  const windows = outputSpansOf(spans, visible).map((w) => `gte(t,${num(w.start)})*lt(t,${num(w.end)})`)
  return `${position}:enable='${windows.length > 0 ? windows.join('+') : '0'}'`
}

/** An unblurred backdrop is solid ink: the base already is, so it draws nothing. */
const isDrawn = (layer: Layer): layer is Drawn => layer.kind === 'video' || (layer.kind === 'backdrop' && layer.blur > 0)

/**
 * The picture layers over a dark base, bottom to top, ending on [v]. `input` is the source stream label.
 * Overlays composite in yuv444: in yuv420 ffmpeg snaps odd offsets to the chroma grid, a 1 px shift.
 */
export function compileVideo(project: ClipProject, input = '[0:v]'): string {
  if (!INPUT_LABEL.test(input)) throw new Error(`Invalid input label "${input}"`)
  const spans = keptSpansOf(project)
  const drawn = project.layers.filter(isDrawn)
  const split =
    drawn.length === 0 ? [] : [`${input}${drawn.length === 1 ? 'null' : `split=${drawn.length}`}${drawn.map((_, i) => `[s${i}]`).join('')}`]
  const chains = drawn.map(
    (layer, i) => `[s${i}]${layer.kind === 'video' ? videoChain(project, spans, layer) : backdropChain(layer)}[l${i}]`,
  )
  // Endless, and cut to length at the top: a base with d= stalls the loop's tpad once cuts are joined.
  const base = `color=c=${BASE_COLOR}:s=${OUT_W}x${OUT_H}:r=${renderFps(project.source.fps)}[base]`
  const overlays = drawn.map(
    (layer, i) => `[${i === 0 ? 'base' : `o${i - 1}`}][l${i}]overlay=${overlayArgs(project, spans, layer)}:format=yuv444[o${i}]`,
  )
  const top = drawn.length === 0 ? 'base' : `o${drawn.length - 1}`
  const length = `trim=duration=${outputDuration(project).toFixed(4)}`
  return [...split, ...chains, base, ...overlays, `[${top}]${length},format=yuv420p[v]`].join(';')
}
