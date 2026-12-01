/**
 * The seven legacy formats (src/infra/vertical.ts layoutFilter) as EDL projects, so old clips open in
 * the editor and, once parity holds, the legacy render can go through the EDL compiler (A7).
 * The sizes mirror layoutFilter's constants; they move here for good when layoutFilter is removed.
 */
import { keptSpans } from '../cuts.ts'
import type { Layout, Region } from '../../infra/vertical.ts'
import { outputAt } from './evaluate.ts'
import type { Animatable, BackdropLayer, ClipProject, HookSlot, Layer, Seconds, Size, Span, VideoLayer } from './types.ts'

/** What migration needs of a stored clip; RunClip satisfies it. */
export interface LegacyClip {
  /** Range in VOD seconds. */
  readonly start: Seconds
  readonly end: Seconds
  /** VOD seconds covered by the horizontal source file. */
  readonly sourceStart: Seconds
  readonly sourceEnd: Seconds
  readonly cuts: readonly Span[]
  readonly subtitles: boolean
}

export interface SourceVideo {
  readonly width: number
  readonly height: number
  readonly fps: number
}

const OUT_W = 1080
const OUT_H = 1920
const FACECAM_CAM_H = 768
const REACTION_CAM_H = 1152
const BLURZOOM_W = 1404
const LEGACY_BLUR = 10
/** zoompan stepped 0.00015 per frame at 30 fps, capped at +15%. */
const ZOOM_PER_SECOND = 0.00015 * 30
const ZOOM_MAX = 1.15
const PIP_CAM_W = 460
const PIP_BORDER = 6
const PIP_X = 48
const PIP_Y = 170
const FULL: Region = { x: 0, y: 0, width: 1, height: 1 }
/** Centre of the signature hook: top-centre style with a 330 px top margin, about 60 px tall. */
const DEFAULT_HOOK_SLOT: HookSlot = { x: 540, y: 360, style: 'hook' }

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)
const round4 = (value: number): number => Number(value.toFixed(4))

/** VOD time at `outputT` seconds into the kept spans (outputT inside the clip). */
function vodAt(spans: readonly Span[], outputT: Seconds): Seconds {
  let left = outputT
  for (const span of spans) {
    const length = span.end - span.start
    if (left <= length) return span.start + left
    left -= length
  }
  return (spans[spans.length - 1] as Span).end
}

interface Placement {
  readonly crop?: Region
  readonly fit: VideoLayer['fit']
  readonly box: Size
  readonly x: number
  readonly y: number
  readonly scale?: Animatable
  readonly border?: VideoLayer['border']
}

const videoLayer = (id: 'game' | 'cam', place: Placement): VideoLayer => ({
  id,
  name: id === 'game' ? 'Gameplay' : 'Facecam',
  visible: null,
  locked: false,
  kind: 'video',
  track: id === 'game' ? 'V1' : 'V2',
  crop: place.crop ?? FULL,
  box: place.box,
  fit: place.fit,
  border: place.border ?? null,
  transform: { x: place.x, y: place.y, scale: place.scale ?? 1, rotation: 0, opacity: 1 },
})

const backdrop: BackdropLayer = { id: 'backdrop', name: 'Sfondo', visible: null, locked: false, kind: 'backdrop', crop: FULL, blur: LEGACY_BLUR }

/** Camera on top at `camH`, gameplay filling the rest below. */
const stacked = (cam: Region, camH: number): Layer[] => [
  videoLayer('cam', { crop: cam, fit: 'cover', box: { width: OUT_W, height: camH }, x: OUT_W / 2, y: camH / 2 }),
  videoLayer('game', { fit: 'cover', box: { width: OUT_W, height: OUT_H - camH }, x: OUT_W / 2, y: camH + (OUT_H - camH) / 2 }),
]

/** The linear push, in output time: it reaches the cap or runs out with the clip. */
function zoomScale(spans: readonly Span[], range: Span): Animatable {
  const duration = outputAt(spans, range.end)
  const pushEnd = Math.min(duration, (ZOOM_MAX - 1) / ZOOM_PER_SECOND)
  return [
    { t: range.start, value: 1, ease: 'linear' },
    { t: round4(vodAt(spans, pushEnd)), value: round4(1 + ZOOM_PER_SECOND * pushEnd), ease: 'linear' },
  ]
}

function pipCam(cam: Region, source: SourceVideo): VideoLayer {
  const height = even((PIP_CAM_W * cam.height * source.height) / (cam.width * source.width))
  return videoLayer('cam', {
    crop: cam,
    fit: 'contain',
    box: { width: PIP_CAM_W, height },
    border: { px: PIP_BORDER, color: 'white' },
    x: PIP_X + (PIP_CAM_W + 2 * PIP_BORDER) / 2,
    y: PIP_Y + (height + 2 * PIP_BORDER) / 2,
  })
}

function layersOf(layout: Layout, source: SourceVideo, spans: readonly Span[], range: Span): Layer[] {
  const full = { box: { width: OUT_W, height: OUT_H }, x: OUT_W / 2, y: OUT_H / 2 }
  switch (layout.kind) {
    case 'blur':
      return [backdrop, videoLayer('game', { ...full, fit: 'contain' })]
    case 'blurzoom': {
      const box = { width: OUT_W, height: even((BLURZOOM_W * source.height) / source.width) }
      return [backdrop, videoLayer('game', { ...full, fit: 'cover', box })]
    }
    case 'crop':
      return [videoLayer('game', { ...full, fit: 'cover' })]
    case 'zoom':
      return [videoLayer('game', { ...full, fit: 'cover', scale: zoomScale(spans, range) })]
    case 'facecam':
      return stacked(layout.cam, FACECAM_CAM_H)
    case 'reaction':
      return stacked(layout.cam, REACTION_CAM_H)
    case 'pip':
      return [videoLayer('game', { ...full, fit: 'cover' }), pipCam(layout.cam, source)]
  }
}

/** A legacy clip and its format as an unsaved EDL project (revision 0). */
export function migrateLegacy(layout: Layout, clip: LegacyClip, source: SourceVideo): ClipProject {
  const range = { start: clip.start, end: clip.end }
  const spans = keptSpans(range.start, range.end, clip.cuts)
  return {
    version: 1,
    revision: 0,
    source: { width: source.width, height: source.height, fps: source.fps, start: clip.sourceStart, end: clip.sourceEnd },
    range,
    cuts: clip.cuts.map((cut) => ({ start: cut.start, end: cut.end })),
    blades: [],
    layers: layersOf(layout, source, spans, range),
    audio: { gainDb: 0, muted: false },
    finish: {
      subtitles: clip.subtitles,
      signature: clip.subtitles,
      punchIn: clip.subtitles,
      loop: clip.subtitles,
      hookSlot: DEFAULT_HOOK_SLOT,
    },
    preset: layout.kind,
  }
}
