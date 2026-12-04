/**
 * The editor presets (spec §8): pure functions that rebuild a project's layers and hook slot. The edit
 * itself (range, cuts, audio, the other finish switches) is kept, so applying a preset is one undoable step.
 */
import type { Layout } from '../../infra/vertical.ts'
import type { HeatLevel } from '../signature.ts'
import { outputDuration } from './evaluate.ts'
import { migrateLegacy } from './migrate.ts'
import { extentOf, gapsOf } from './segments.ts'
import { SAFE_ZONES } from './safe-zones.ts'
import type { BackdropLayer, ClipProject, HookSlot, Layer, Region, ShapeLayer, Span, TextLayer, Transform, VideoLayer } from './types.ts'

export type EditorPreset = 'split' | 'cinema' | 'focus'
export const EDITOR_PRESETS: readonly EditorPreset[] = ['split', 'cinema', 'focus']

export interface PresetContext {
  /** The facecam region of the source; null when the clip has none. */
  readonly cam: Region | null
  /** VOD seconds of the chat peak; null when unknown. */
  readonly peakAt: number | null
  /** Chat heat in output seconds, as the signature meter reads it. */
  readonly heat: readonly HeatLevel[]
  /** Busiest chat moment of the clip against the run median; null without chat. */
  readonly chatRatio: number | null
}

const OUT_W = 1080
const OUT_H = 1920
const FULL: Region = { x: 0, y: 0, width: 1, height: 1 }

const place = (x: number, y: number, extra: Partial<Transform> = {}): Transform => ({ x, y, scale: 1, rotation: 0, opacity: 1, ...extra })

const video = (id: string, name: string, crop: Region, box: VideoLayer['box'], transform: Transform, extra: Partial<VideoLayer> = {}): VideoLayer => ({
  id,
  name,
  visible: null,
  locked: false,
  kind: 'video',
  track: 'V1',
  crop,
  box,
  fit: 'cover',
  border: null,
  transform,
  ...extra,
})

const rect = (id: string, name: string, box: ShapeLayer['box']): ShapeLayer => ({ id, name, visible: null, locked: false, kind: 'rect', box, color: 'yellow' })

function withLayout(project: ClipProject, layers: readonly Layer[], hookSlot: HookSlot, preset: ClipProject['preset']): ClipProject {
  return { ...project, layers, preset, finish: { ...project.finish, hookSlot } }
}

function needCam(ctx: PresetContext): Region {
  if (!ctx.cam) throw new Error('This preset needs the cam region: mark the facecam first')
  return ctx.cam
}

/* Split: cam on top, a yellow divider, the game below; the hook rides the divider as a label. */
const SPLIT_CAM_H = 760
const SPLIT_DIVIDER_H = 14

function split(project: ClipProject, ctx: PresetContext): ClipProject {
  const cam = needCam(ctx)
  const gameTop = SPLIT_CAM_H + SPLIT_DIVIDER_H
  const gameH = OUT_H - gameTop
  const layers = [
    video('game', 'Gioco', FULL, { width: OUT_W, height: gameH }, place(OUT_W / 2, gameTop + gameH / 2)),
    video('cam', 'Cam', cam, { width: OUT_W, height: SPLIT_CAM_H }, place(OUT_W / 2, SPLIT_CAM_H / 2), { track: 'V2' }),
    rect('divider', 'Divisore', { x: 0, y: SPLIT_CAM_H, width: OUT_W, height: SPLIT_DIVIDER_H }),
  ]
  return withLayout(project, layers, { x: OUT_W / 2, y: SPLIT_CAM_H + SPLIT_DIVIDER_H / 2, style: 'label' }, 'split')
}

/* Cinema: the 16:9 game between two yellow rules on a plain ground, the chat heat drawn underneath. */
const CINEMA_GAME_H = 608
const CINEMA_GAME_Y = 860
const RULE_H = 6
const CINEMA_HOOK: HookSlot = { x: OUT_W / 2, y: SAFE_ZONES.top + 190, style: 'hook' }
const HEAT_BARS = 12
const HEAT_LEFT = SAFE_ZONES.left
const HEAT_RIGHT = OUT_W - SAFE_ZONES.right
const HEAT_GAP = 8
const HEAT_BASE = 1330
const HEAT_MAX_H = 90
const HEAT_MIN_H = 4
const CHAT_LABEL_Y = 1390

/** The heat level at an output time: the last step at or before it. */
const levelAt = (heat: readonly HeatLevel[], t: number): number => heat.filter((step) => step.at <= t).at(-1)?.level ?? 0

function heatBars(heat: readonly HeatLevel[], duration: number): ShapeLayer[] {
  if (heat.length === 0 || duration <= 0) return []
  const pitch = (HEAT_RIGHT - HEAT_LEFT + HEAT_GAP) / HEAT_BARS
  return Array.from({ length: HEAT_BARS }, (_, i) => {
    const level = Math.min(1, Math.max(0, levelAt(heat, ((i + 0.5) * duration) / HEAT_BARS)))
    const height = Math.round(HEAT_MIN_H + level * (HEAT_MAX_H - HEAT_MIN_H))
    return rect(`heat-${i + 1}`, `Calore ${i + 1}`, { x: Math.round(HEAT_LEFT + i * pitch), y: HEAT_BASE - height, width: Math.round(pitch - HEAT_GAP), height })
  })
}

const chatLabel = (ratio: number): TextLayer => ({
  id: 'chat-label',
  name: 'Chat',
  visible: null,
  locked: false,
  kind: 'text',
  text: `CHAT ×${ratio}`,
  style: 'label',
  upper: true,
  transform: place(OUT_W / 2, CHAT_LABEL_Y),
})

function cinema(project: ClipProject, ctx: PresetContext): ClipProject {
  const top = CINEMA_GAME_Y - CINEMA_GAME_H / 2
  const backdrop: BackdropLayer = { id: 'bg', name: 'Fondo', visible: null, locked: false, kind: 'backdrop', crop: FULL, blur: 0 }
  const layers: Layer[] = [
    backdrop,
    video('game', 'Gioco', FULL, { width: OUT_W, height: CINEMA_GAME_H }, place(OUT_W / 2, CINEMA_GAME_Y)),
    rect('rule-top', 'Filo sopra', { x: 0, y: top - RULE_H, width: OUT_W, height: RULE_H }),
    rect('rule-bottom', 'Filo sotto', { x: 0, y: top + CINEMA_GAME_H, width: OUT_W, height: RULE_H }),
    ...heatBars(ctx.heat, outputDuration(project)),
    ...(ctx.chatRatio !== null ? [chatLabel(ctx.chatRatio)] : []),
  ]
  return withLayout(project, layers, CINEMA_HOOK, 'cinema')
}

/* Focus: the cam fills the frame; at the chat peak the game pops in as a bordered picture-in-picture. */
const PIP_W = 520
const PIP_H = 292
const PIP_MARGIN = SAFE_ZONES.left
const PIP_TOP = SAFE_ZONES.top + 20
const POP_SECONDS = 0.3
const POP_FROM_SCALE = 0.6
/** Below this many source pixels of cam height, a full-frame cam looks soft. */
export const FOCUS_MIN_CAM_PX = 640

const roundTime = (t: number): number => Math.round(t * 1000) / 1000

/** The pop-in ends on the peak, kept inside the range so its two keyframes never meet. */
function popSpan(range: Span, peakAt: number | null): Span {
  const peak = Math.min(range.end, Math.max(range.start + POP_SECONDS, peakAt ?? range.start))
  // Rounded to the millisecond, then clamped again: rounding alone can step just outside the range.
  const inRange = (t: number): number => Math.min(range.end, Math.max(range.start, roundTime(t)))
  return { start: inRange(peak - POP_SECONDS), end: inRange(peak) }
}

function focus(project: ClipProject, ctx: PresetContext): ClipProject {
  const cam = needCam(ctx)
  const extent = extentOf(project)
  const pop = popSpan(extent, ctx.peakAt)
  const pip = place(PIP_MARGIN + PIP_W / 2, PIP_TOP + PIP_H / 2, {
    scale: [
      { t: pop.start, value: POP_FROM_SCALE, ease: 'easeOut' },
      { t: pop.end, value: 1, ease: 'linear' },
    ],
    opacity: [
      { t: pop.start, value: 0, ease: 'linear' },
      { t: pop.end, value: 1, ease: 'linear' },
    ],
  })
  const layers = [
    video('cam', 'Cam', cam, { width: OUT_W, height: OUT_H }, place(OUT_W / 2, OUT_H / 2)),
    video('game', 'Gioco', FULL, { width: PIP_W, height: PIP_H }, pip, {
      track: 'V2',
      border: { px: 6, color: 'yellow' },
      visible: { start: pop.start, end: extent.end },
    }),
  ]
  return withLayout(project, layers, { x: OUT_W / 2, y: PIP_TOP + PIP_H + 120, style: 'hook' }, 'focus')
}

/** True when the cam region is too short in the source to fill the frame sharply: suggest Split instead. */
export function focusTooSoft(cam: Region, source: ClipProject['source']): boolean {
  return cam.height * source.height < FOCUS_MIN_CAM_PX
}

/** The facecam region: the one marked on the clip's layout, else the crop of a project layer called cam. */
export function camRegionOf(project: ClipProject, layout: Layout | null): Region | null {
  if (layout && 'cam' in layout) return layout.cam
  const layer = project.layers.find((candidate) => candidate.id === 'cam' && candidate.kind === 'video')
  return layer?.kind === 'video' ? layer.crop : null
}

/** Where a streamer's webcam usually sits (top right): the starting point when none was marked. */
export const DEFAULT_CAM: Region = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }

export interface PresetCam {
  readonly region: Region
  /** True while it is still the default spot: the user aligns the cam layer in the source viewer. */
  readonly guessed: boolean
}

/** The facecam the cam presets build on: the marked one, else a guess, so Split and Focus are never locked out. */
export function presetCam(project: ClipProject, layout: Layout | null): PresetCam {
  const region = camRegionOf(project, layout) ?? DEFAULT_CAM
  const guessed = (['x', 'y', 'width', 'height'] as const).every((key) => region[key] === DEFAULT_CAM[key])
  return { region, guessed }
}

const BUILDERS: Readonly<Record<EditorPreset, (project: ClipProject, ctx: PresetContext) => ClipProject>> = { split, cinema, focus }

export function applyPreset(project: ClipProject, preset: EditorPreset, ctx: PresetContext): ClipProject {
  return BUILDERS[preset](project, ctx)
}

/** A classic format of the old review screen, rebuilt as layers; the edit and the finish stay as they are. */
export function applyClassic(project: ClipProject, layout: Layout): ClipProject {
  const legacy = migrateLegacy(
    layout,
    {
      start: extentOf(project).start,
      end: extentOf(project).end,
      sourceStart: project.source.start,
      sourceEnd: project.source.end,
      cuts: gapsOf(project),
      subtitles: project.finish.subtitles,
    },
    project.source,
  )
  return { ...project, layers: legacy.layers, preset: legacy.preset }
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

/** How much louder the chat got in the range: its busiest bucket against the run median, rounded; null without chat. */
export function chatRatio(buckets: readonly { readonly start: number; readonly messages: number }[], range: Span): number | null {
  const inRange = buckets.filter((bucket) => bucket.start >= range.start && bucket.start < range.end)
  if (inRange.length === 0) return null
  const base = median(buckets.map((bucket) => bucket.messages))
  const peak = Math.max(...inRange.map((bucket) => bucket.messages))
  if (base <= 0 || peak <= 0) return null
  return Math.max(1, Math.round(peak / base))
}
