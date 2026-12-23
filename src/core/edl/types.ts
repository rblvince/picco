/**
 * The clip project (EDL v1): the single source of truth of the editor. Pure data, no Node imports,
 * so the web app can load this module at runtime. Times are VOD seconds, like `cuts`: trimming or
 * cutting never moves a keyframe. Positions are pixels of the 1080x1920 output.
 */
import type { Span } from '../cuts.ts'
import type { Layout, Region } from '../../infra/vertical.ts'

export type { Region, Span }

export type Seconds = number

/**
 * Local CC0 8-bit sound effects (spec 2026-12-09 suono-8bit), synthesized into assets/sfx/<id>.wav:
 * four cut variants (whoosh, zip, blip, sweep), the cold open's rise and the emphasis impact.
 */
export const SOUNDS = ['whoosh', 'impact', 'zip', 'blip', 'sweep', 'rise'] as const
export type Sound = (typeof SOUNDS)[number]

/** A sound effect played at a VOD moment of the edit. */
export interface SoundCue {
  readonly at: Seconds
  readonly sound: Sound
}

export const EASES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'] as const
export type Ease = (typeof EASES)[number]

export interface Keyframe {
  readonly t: Seconds
  readonly value: number
  /** Curve from this keyframe to the next one. */
  readonly ease: Ease
}

/** A constant, or keyframes sorted by strictly increasing time. */
export type Animatable = number | readonly Keyframe[]

export const TRANSFORM_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const
export type TransformProp = (typeof TRANSFORM_PROPS)[number]

/** x/y are the layer centre in output pixels; scale 1 is the layer's natural box; rotation in degrees. */
export type Transform = { readonly [P in TransformProp]: Animatable }

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Box extends Size {
  readonly x: number
  readonly y: number
}

interface LayerBase {
  readonly id: string
  readonly name: string
  /** VOD seconds; null shows the layer for the whole clip. */
  readonly visible: Span | null
  readonly locked: boolean
}

export interface VideoLayer extends LayerBase {
  readonly kind: 'video'
  readonly track: 'V1' | 'V2'
  /** Fractions of the source frame, any aspect ratio. */
  readonly crop: Region
  /** Size in output pixels at scale 1. */
  readonly box: Size
  readonly fit: 'cover' | 'contain'
  readonly border: { readonly px: number; readonly color: 'white' | 'yellow' } | null
  readonly transform: Transform
}

/** Full-frame fill behind everything: blurred source, or solid ink when blur is 0. */
export interface BackdropLayer extends LayerBase {
  readonly kind: 'backdrop'
  readonly crop: Region
  readonly blur: number
}

export const SHAPE_COLORS = ['yellow', 'ink', 'paper'] as const

export interface ShapeLayer extends LayerBase {
  readonly kind: 'rect'
  readonly box: Box
  readonly color: (typeof SHAPE_COLORS)[number]
}

export const TEXT_STYLES = ['hook', 'label', 'plain'] as const
export type TextStyle = (typeof TEXT_STYLES)[number]

/** Drawn through ASS: x/y may move between two keyframes, scale and rotation stay constant. */
export interface TextLayer extends LayerBase {
  readonly kind: 'text'
  readonly text: string
  readonly style: TextStyle
  readonly upper: boolean
  readonly transform: Transform
}

export type Layer = BackdropLayer | VideoLayer | ShapeLayer | TextLayer
export type LayerKind = Layer['kind']

/** Where a preset wants the signature's hook title: centre in output pixels. */
export interface HookSlot {
  readonly x: number
  readonly y: number
  readonly style: 'hook' | 'label'
}

export type LegacyKind = Layout['kind']
export type PresetId = 'split' | 'cinema' | 'focus' | LegacyKind

export interface Finish {
  readonly subtitles: boolean
  readonly signature: boolean
  readonly punchIn: boolean
  readonly loop: boolean
  /** Alternate 100/112 % framing on every jump cut (spec M5); absent on older projects. */
  readonly zoomCuts?: boolean
  readonly hookSlot: HookSlot
}

/** One shot of the edit: a stretch of VOD time, played in list order (spec M1). */
export interface Segment {
  readonly id: string
  readonly source: Span
}

export interface ClipProject {
  readonly version: 2
  /** Bumped on every save; a stale revision is refused. */
  readonly revision: number
  readonly source: {
    readonly width: number
    readonly height: number
    readonly fps: number
    /** VOD seconds covered by the horizontal source file. */
    readonly start: Seconds
    readonly end: Seconds
  }
  /** The edit, in playback order; a segment may come before an earlier one or repeat (cold open). */
  readonly segments: readonly Segment[]
  /** Blade points not yet turned into a cut, sorted. */
  readonly blades: readonly Seconds[]
  /** Bottom to top. */
  readonly layers: readonly Layer[]
  readonly audio: { readonly gainDb: number; readonly muted: boolean; readonly cues?: readonly SoundCue[] }
  readonly finish: Finish
  /** VOD seconds that get a punch-in (spec M5), kept sorted by the editor; absent on older projects. */
  readonly emphases?: readonly Seconds[]
  /** Where the project started from; informational only. */
  readonly preset: PresetId | null
}
