/**
 * Replays a draw plan on a 2D canvas. Only the canvas calls every browser implements alike: no
 * `ctx.filter` (unreliable in Safari), the backdrop blur comes from shrinking into a small buffer
 * and smoothing it back up, as the render does with its 270-wide copy.
 */
import { BASE_COLOR, CANVAS, type BackdropOp, type DrawOp, type VideoOp } from './draw.ts'

/** The subset of CanvasRenderingContext2D the painter uses, so tests can record the calls. */
export type PaintContext = Pick<
  CanvasRenderingContext2D,
  'save' | 'restore' | 'setTransform' | 'rotate' | 'fillRect' | 'drawImage' | 'fillStyle' | 'globalAlpha' | 'imageSmoothingEnabled'
>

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

/** Clears to the base colour, then paints every operation bottom to top. */
export function paint(ctx: PaintContext, scratch: Scratch, source: CanvasImageSource, ops: readonly DrawOp[]): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.imageSmoothingEnabled = true
  ctx.fillStyle = BASE_COLOR
  ctx.fillRect(0, 0, CANVAS.width, CANVAS.height)
  for (const op of ops) {
    if (op.kind === 'backdrop') paintBackdrop(ctx, scratch, source, op)
    else paintVideo(ctx, source, op)
  }
}
