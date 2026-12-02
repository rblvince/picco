/**
 * Replays a draw plan on a 2D canvas. Only the canvas calls every browser implements alike: no
 * `ctx.filter` (unreliable in Safari), the backdrop blur comes from shrinking into a small buffer
 * and smoothing it back up, as the render does with its 270-wide copy.
 */
import { BASE_COLOR, CANVAS, type BackdropOp, type DrawOp, type TextOp, type VideoOp } from './draw.ts'

/** The subset of CanvasRenderingContext2D the painter uses, so tests can record the calls. */
export type PaintContext = Pick<
  CanvasRenderingContext2D,
  | 'save'
  | 'restore'
  | 'setTransform'
  | 'rotate'
  | 'fillRect'
  | 'drawImage'
  | 'fillStyle'
  | 'globalAlpha'
  | 'imageSmoothingEnabled'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'lineWidth'
  | 'lineJoin'
  | 'strokeStyle'
  | 'measureText'
  | 'fillText'
  | 'strokeText'
>

/** The browser's nearest match to the render's Arial Black. */
const FONT_FAMILY = '"Arial Black", "Arial Bold", Arial, sans-serif'

/** A small offscreen canvas for the backdrop; resized only when the blur changes. */
export interface Scratch {
  readonly canvas: { width: number; height: number }
  readonly ctx: PaintContext
}

function paintBackdrop(ctx: PaintContext, scratch: Scratch, source: CanvasImageSource, op: BackdropOp): void {
  const { width, height } = op.buffer
  if (scratch.canvas.width !== width) scratch.canvas.width = width
  if (scratch.canvas.height !== height) scratch.canvas.height = height
  scratch.ctx.imageSmoothingEnabled = true
  scratch.ctx.drawImage(source, op.src.x, op.src.y, op.src.width, op.src.height, 0, 0, width, height)
  ctx.drawImage(scratch.canvas as CanvasImageSource, 0, 0, width, height, 0, 0, CANVAS.width, CANVAS.height)
}

function paintVideo(ctx: PaintContext, source: CanvasImageSource, op: VideoOp): void {
  const { width, height } = op.size
  ctx.save()
  ctx.globalAlpha = op.opacity
  ctx.setTransform(1, 0, 0, 1, op.x, op.y)
  if (op.radians !== 0) ctx.rotate(op.radians)
  if (op.border) {
    const px = op.border.px
    ctx.fillStyle = op.border.color
    ctx.fillRect(-width / 2 - px, -height / 2 - px, width + 2 * px, height + 2 * px)
  }
  ctx.drawImage(source, op.src.x, op.src.y, op.src.width, op.src.height, -width / 2, -height / 2, width, height)
  ctx.restore()
}

/** One centred line: libass's opaque box or outline, then the glyphs. The browser font is close, not exact (§6.2). */
function paintText(ctx: PaintContext, op: TextOp): void {
  const { look, scale } = op
  ctx.save()
  ctx.globalAlpha = op.opacity
  ctx.setTransform(1, 0, 0, 1, op.x, op.y)
  if (op.radians !== 0) ctx.rotate(op.radians)
  ctx.font = `900 ${look.size * scale}px ${FONT_FAMILY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (look.box) {
    const pad = look.box.pad * scale
    const width = ctx.measureText(op.text).width + 2 * pad
    const height = look.line * scale + 2 * pad
    ctx.fillStyle = look.box.color
    ctx.fillRect(-width / 2, -height / 2, width, height)
  }
  if (look.stroke) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = look.stroke.width * 2 * scale
    ctx.strokeStyle = look.stroke.color
    ctx.strokeText(op.text, 0, 0)
  }
  ctx.fillStyle = look.fill
  ctx.fillText(op.text, 0, 0)
  ctx.restore()
}

/** Clears to the base colour, then paints every operation bottom to top. */
export function paint(ctx: PaintContext, scratch: Scratch, source: CanvasImageSource, ops: readonly DrawOp[]): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.imageSmoothingEnabled = true
  ctx.fillStyle = BASE_COLOR
  ctx.fillRect(0, 0, CANVAS.width, CANVAS.height)
  for (const op of ops) {
    if (op.kind === 'backdrop') paintBackdrop(ctx, scratch, source, op)
    else if (op.kind === 'video') paintVideo(ctx, source, op)
    else if (op.kind === 'text') paintText(ctx, op)
    else {
      ctx.fillStyle = op.color
      ctx.fillRect(op.rect.x, op.rect.y, op.rect.width, op.rect.height)
    }
  }
}
