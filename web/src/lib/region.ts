import { DEFAULT_CAM } from '../../../src/core/edl/presets.ts'

/** Rectangle as fractions (0–1) of the video frame; mirrors the server's facecam region. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export const MIN_REGION_SIZE = 0.05
/** Same default spot the editor's cam presets start from. */
export const DEFAULT_FACECAM: Region = DEFAULT_CAM

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const round = (value: number): number => Math.round(value * 10_000) / 10_000

export function moveRegion(region: Region, dx: number, dy: number): Region {
  return {
    ...region,
    x: round(clamp(region.x + dx, 0, 1 - region.width)),
    y: round(clamp(region.y + dy, 0, 1 - region.height)),
  }
}

export function resizeRegion(region: Region, dx: number, dy: number): Region {
  return {
    ...region,
    width: round(clamp(region.width + dx, MIN_REGION_SIZE, 1 - region.x)),
    height: round(clamp(region.height + dy, MIN_REGION_SIZE, 1 - region.y)),
  }
}
