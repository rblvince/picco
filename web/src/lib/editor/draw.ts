/**
 * What the program viewer paints at one instant (spec §6.2), as plain data: the canvas component only
 * replays these operations. Mirrors the ffmpeg compiler's chains (src/core/edl/compile.ts) at half the
 * output size, so the preview and the render agree on crop, fit, border, position, rotation and opacity.
 */
import { evaluate, type ResolvedTransform } from '../../../../src/core/edl/evaluate.ts'
import type { BackdropLayer, ClipProject, Region, Size, VideoLayer } from '../../../../src/core/edl/types.ts'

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

export type DrawOp = BackdropOp | VideoOp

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

/**
 * The operations for VOD time `tVod`, bottom to top. `video` is the decoded frame size (the proxy may be
 * smaller than the source; crops are fractions, so they carry over). Rects and text arrive with B6.
 */
export function drawPlan(project: ClipProject, tVod: number, video: Size): DrawOp[] {
  if (video.width <= 0 || video.height <= 0) return []
  const resolved = evaluate(project, tVod)
  return project.layers.flatMap((layer, index): DrawOp[] => {
    const state = resolved[index]
    if (!state?.visible) return []
    if (layer.kind === 'backdrop') {
      const op = backdropOp(layer, video)
      return op ? [op] : []
    }
    if (layer.kind === 'video' && state.transform) {
      const op = videoOp(layer, state.transform, video)
      return op.opacity > 0 && op.size.width > 0 && op.size.height > 0 ? [op] : []
    }
    return []
  })
}
