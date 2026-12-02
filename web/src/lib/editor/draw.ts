/**
 * What the program viewer paints at one instant (spec §6.2), as plain data: the canvas component only
 * replays these operations. Mirrors the ffmpeg compiler's chains (src/core/edl/compile.ts) at half the
 * output size, so the preview and the render agree on crop, fit, border, position, rotation and opacity.
 */
import { evaluate, type ResolvedTransform } from '../../../../src/core/edl/evaluate.ts'
import { sanitizeAssText } from '../../../../src/core/ass.ts'
import type { BackdropLayer, ClipProject, Region, ShapeLayer, Size, TextLayer, TextStyle, VideoLayer } from '../../../../src/core/edl/types.ts'

export const OUTPUT: Size = { width: 1080, height: 1920 }
/** The canvas is half the output: 540×960. */
export const PREVIEW_SCALE = 0.5
export const CANVAS: Size = { width: OUTPUT.width * PREVIEW_SCALE, height: OUTPUT.height * PREVIEW_SCALE }
/** The render's solid base, seen wherever no layer covers it. */
export const BASE_COLOR = '#121318'
export const BORDER_COLORS = { white: '#ffffff', yellow: '#ffe01a' } as const

/** The render blurs a 270-wide copy of the backdrop (BLUR_W); radius above 60 is capped there too. */
const BLUR_W = 270
const MAX_BLUR_RADIUS = 60
/** Largest backdrop buffer: spec §6.2 draws it on 135×240 at most and scales it up. */
const BACKDROP_MAX_W = 135
const BACKDROP_MIN_W = 4

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface BackdropOp {
  readonly kind: 'backdrop'
  readonly id: string
  /** Part of the video frame to sample, in video pixels. */
  readonly src: Rect
  /** The small buffer it is shrunk into before filling the canvas: smaller means blurrier. */
  readonly buffer: Size
}

export interface VideoOp {
  readonly kind: 'video'
  readonly id: string
  readonly src: Rect
  /** Picture size on the canvas, scale applied, border excluded. */
  readonly size: Size
  /** Centre on the canvas. */
  readonly x: number
  readonly y: number
  readonly radians: number
  readonly opacity: number
  readonly border: { readonly px: number; readonly color: string } | null
}

export interface RectOp {
  readonly kind: 'rect'
  readonly id: string
  readonly rect: Rect
  readonly color: string
}

/** How a text style looks on the canvas, in canvas pixels at scale 1. */
export interface TextLook {
  /** Font size (em). */
  readonly size: number
  /** Line height as libass lays it: the ASS font size. */
  readonly line: number
  readonly fill: string
  /** Outline around the glyphs (ASS border style 1). */
  readonly stroke: { readonly width: number; readonly color: string } | null
  /** Opaque box behind the line (ASS border style 3), padded by the outline. */
  readonly box: { readonly pad: number; readonly color: string } | null
}

export interface TextOp {
  readonly kind: 'text'
  readonly id: string
  /** As the render writes it: one line, braces swapped, upper-cased when asked. */
  readonly text: string
  /** Centre on the canvas (\\an5). */
  readonly x: number
  readonly y: number
  readonly radians: number
  readonly scale: number
  readonly opacity: number
  readonly look: TextLook
}

export type DrawOp = BackdropOp | VideoOp | RectOp | TextOp

/** libass sizes a font so its ascent plus descent (1.41 em for Arial Black) equals the ASS size. */
const ASS_EM = 0.71
const SHAPE_COLORS: Readonly<Record<ShapeLayer['color'], string>> = { yellow: BORDER_COLORS.yellow, ink: BASE_COLOR, paper: '#ffffff' }

/** The ASS styles of compileAss.ts and signature.ts: Hook, Tag and Plain. */
const ASS_LOOKS: Readonly<Record<TextStyle, { size: number; fill: string; outline: number; outlineColor: string; boxed: boolean }>> = {
  hook: { size: 60, fill: '#ffffff', outline: 18, outlineColor: '#000000', boxed: true },
  label: { size: 40, fill: '#000000', outline: 14, outlineColor: BORDER_COLORS.yellow, boxed: true },
  plain: { size: 64, fill: '#ffffff', outline: 6, outlineColor: '#000000', boxed: false },
}

function lookOf(style: TextStyle): TextLook {
  const ass = ASS_LOOKS[style]
  const outline = ass.outline * PREVIEW_SCALE
  return {
    size: ass.size * ASS_EM * PREVIEW_SCALE,
    line: ass.size * PREVIEW_SCALE,
    fill: ass.fill,
    stroke: ass.boxed ? null : { width: outline, color: ass.outlineColor },
    box: ass.boxed ? { pad: outline, color: ass.outlineColor } : null,
  }
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)

/** The crop region in video pixels. */
export function regionRect(region: Region, video: Size): Rect {
  return { x: region.x * video.width, y: region.y * video.height, width: region.width * video.width, height: region.height * video.height }
}

/** The centred part of `rect` with the aspect ratio of `target`: what `scale…increase,crop` keeps. */
export function coverRect(rect: Rect, target: Size): Rect {
  const wanted = target.width / target.height
  if (rect.width / rect.height > wanted) {
    const width = rect.height * wanted
    return { ...rect, x: rect.x + (rect.width - width) / 2, width }
  }
  const height = rect.width / wanted
  return { ...rect, y: rect.y + (rect.height - height) / 2, height }
}

/** The largest size with the aspect of `inner` that fits `box`: what `scale…decrease` gives. */
export function containSize(inner: Size, box: Size): Size {
  const ratio = Math.min(box.width / inner.width, box.height / inner.height)
  return { width: inner.width * ratio, height: inner.height * ratio }
}

/** A blur radius as a buffer size: shrinking by about the radius blurs like the render's box blur. */
export function backdropBuffer(blur: number): Size {
  const radius = clamp(Math.round(blur), 0, MAX_BLUR_RADIUS)
  const width = clamp(Math.round(BLUR_W / (radius + 1)), BACKDROP_MIN_W, BACKDROP_MAX_W)
  return { width, height: Math.round((width * OUTPUT.height) / OUTPUT.width) }
}

function backdropOp(layer: BackdropLayer, video: Size): BackdropOp | null {
  // an unblurred backdrop is solid ink in the render: the base colour already shows it
  if (layer.blur <= 0) return null
  return { kind: 'backdrop', id: layer.id, src: coverRect(regionRect(layer.crop, video), OUTPUT), buffer: backdropBuffer(layer.blur) }
}

/** As in the render: a constant scale sizes the box before the border pads it; an animated one scales both. */
const borderScale = (layer: VideoLayer, transform: ResolvedTransform): number => (typeof layer.transform.scale === 'number' ? 1 : transform.scale)

function videoOp(layer: VideoLayer, transform: ResolvedTransform, video: Size): VideoOp {
  const crop = regionRect(layer.crop, video)
  const box = { width: layer.box.width * transform.scale, height: layer.box.height * transform.scale }
  const src = layer.fit === 'cover' ? coverRect(crop, box) : crop
  const size = layer.fit === 'cover' ? box : containSize(crop, box)
  return {
    kind: 'video',
    id: layer.id,
    src,
    size: { width: size.width * PREVIEW_SCALE, height: size.height * PREVIEW_SCALE },
    x: transform.x * PREVIEW_SCALE,
    y: transform.y * PREVIEW_SCALE,
    radians: (transform.rotation * Math.PI) / 180,
    opacity: clamp(transform.opacity, 0, 1),
    border: layer.border ? { px: layer.border.px * borderScale(layer, transform) * PREVIEW_SCALE, color: BORDER_COLORS[layer.border.color] } : null,
  }
}

function rectOp(layer: ShapeLayer): RectOp {
  const { x, y, width, height } = layer.box
  const rect = { x: x * PREVIEW_SCALE, y: y * PREVIEW_SCALE, width: width * PREVIEW_SCALE, height: height * PREVIEW_SCALE }
  return { kind: 'rect', id: layer.id, rect, color: SHAPE_COLORS[layer.color] }
}

function textOp(layer: TextLayer, transform: ResolvedTransform): TextOp {
  return {
    kind: 'text',
    id: layer.id,
    text: sanitizeAssText(layer.text, layer.upper),
    x: transform.x * PREVIEW_SCALE,
    y: transform.y * PREVIEW_SCALE,
    radians: (transform.rotation * Math.PI) / 180,
    scale: transform.scale,
    opacity: clamp(transform.opacity, 0, 1),
    look: lookOf(layer.style),
  }
}

/**
 * The operations for VOD time `tVod`, bottom to top. `video` is the decoded frame size (the proxy may be
 * smaller than the source; crops are fractions, so they carry over). Texts and shapes come after every
 * video, in project order: the render burns them in with libass once the picture is composed.
 */
export function drawPlan(project: ClipProject, tVod: number, video: Size): DrawOp[] {
  if (video.width <= 0 || video.height <= 0) return []
  const resolved = evaluate(project, tVod)
  const ops = project.layers.flatMap((layer, index): DrawOp[] => {
    const state = resolved[index]
    if (!state?.visible) return []
    if (layer.kind === 'backdrop') {
      const op = backdropOp(layer, video)
      return op ? [op] : []
    }
    if (layer.kind === 'rect') return [rectOp(layer)]
    if (!state.transform) return []
    const op = layer.kind === 'video' ? videoOp(layer, state.transform, video) : textOp(layer, state.transform)
    const empty = op.kind === 'video' && (op.size.width <= 0 || op.size.height <= 0)
    return op.opacity > 0 && !empty ? [op] : []
  })
  const burnedIn = (op: DrawOp): boolean => op.kind === 'rect' || op.kind === 'text'
  return [...ops.filter((op) => !burnedIn(op)), ...ops.filter(burnedIn)]
}
