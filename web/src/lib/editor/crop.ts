/**
 * Free crop in the source viewer (spec §7.3): rectangles in fractions of the real source, any aspect.
 * The aspect stays locked to what fills the layer's box; ⌥ unlocks it.
 */
import { updateLayer } from '../../../../src/core/edl/ops.ts'
import type { BackdropLayer, ClipProject, Region, Size, VideoLayer } from '../../../../src/core/edl/types.ts'
import { MIN_REGION_SIZE, moveRegion, resizeRegion } from '../region.ts'

/** The vertical output the backdrop fills, in pixels. */
const OUTPUT: Size = { width: 1080, height: 1920 }

export type CropLayer = VideoLayer | BackdropLayer
export type CropMode = 'move' | 'resize'

export interface CropLock {
  /** Width / height of the crop in source fractions. */
  readonly ratio: number
  /** ⌥ held: any aspect. */
  readonly free: boolean
}

const isCropLayer = (layer: ClipProject['layers'][number]): layer is CropLayer =>
  layer.kind === 'video' || layer.kind === 'backdrop'

/** Width/height in source fractions of a crop whose pixels exactly fill `box`. */
const ratioFor = (box: Size, source: Size): number => (box.width / box.height) * (source.height / source.width)

export const cropRatio = (layer: VideoLayer, source: Size): number => ratioFor(layer.box, source)
export const backdropRatio = (source: Size): number => ratioFor(OUTPUT, source)

/** The ratio a layer's crop keeps while locked. */
export const lockRatio = (layer: CropLayer, source: Size): number =>
  layer.kind === 'video' ? cropRatio(layer, source) : backdropRatio(source)

/** Layers the source viewer can reframe, the topmost first. */
export function croppable(project: ClipProject): CropLayer[] {
  return project.layers.filter(isCropLayer).filter((layer) => !layer.locked).reverse()
}

const area = (layer: CropLayer): number => layer.crop.width * layer.crop.height

/**
 * The order the source viewer paints the crops in: widest first, so a crop drawn inside another (the facecam
 * over the full game frame) stays on top and can be grabbed. Equal areas keep their order.
 */
export function smallestOnTop(layers: readonly CropLayer[]): CropLayer[] {
  return [...layers].sort((a, b) => area(b) - area(a))
}

const round = (value: number): number => Math.round(value * 10_000) / 10_000

/** A resize that keeps `ratio`: the width follows the drag, bounded by the frame and the minimum size. */
function lockedResize(region: Region, dx: number, ratio: number): Region {
  const widest = Math.min(1 - region.x, (1 - region.y) * ratio)
  const narrowest = Math.min(widest, Math.max(MIN_REGION_SIZE, MIN_REGION_SIZE * ratio))
  const width = Math.min(widest, Math.max(narrowest, region.width + dx))
  return { ...region, width: round(width), height: round(width / ratio) }
}

/** The crop after dragging by (dx, dy) fractions of the frame from `start`. */
export function dragCrop(start: Region, mode: CropMode, dx: number, dy: number, lock: CropLock): Region {
  if (mode === 'move') return moveRegion(start, dx, dy)
  return lock.free ? resizeRegion(start, dx, dy) : lockedResize(start, dx, lock.ratio)
}

/** Replaces a crop; a locked layer, or one without a crop, is left as it is. */
export function setCrop(project: ClipProject, id: string, crop: Region): ClipProject {
  const layer = project.layers.find((candidate) => candidate.id === id)
  if (!layer || layer.locked || !isCropLayer(layer)) return project
  return updateLayer(project, id, (current) => ({ ...(current as CropLayer), crop }))
}
