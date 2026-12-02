/**
 * The legacy layout graphs as they were rendered before the editor (removed from src/infra/vertical.ts in A7),
 * frozen here as the reference the migrated projects are measured against. Never used by the app.
 */
import type { Layout, Region } from '../../src/infra/vertical.ts'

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

const f4 = (value: number): string => value.toFixed(4)

/** Center crop of the widest strip with the given aspect ratio that fits the frame. */
const centerCrop = (aspectW: number, aspectH: number): string =>
  `crop=w='min(iw,ih*${aspectW}/${aspectH})':h='min(ih,iw*${aspectH}/${aspectW})'`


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

export function legacyLayoutGraph(layout: Layout): string {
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

