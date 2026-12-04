/**
 * Validation of the clip project (EDL v2; stored v1 projects are upgraded first). Self-contained (zod + pure core), so the server checks
 * what it stores and the web app checks what it sends with the same rules.
 */
import { z } from 'zod'
import { MIN_KEPT_SECONDS, spansDuration } from '../cuts.ts'
import { extentOf, upgradeProject } from './segments.ts'
import type { ClipProject } from './types.ts'
import { EASES, SHAPE_COLORS, SOUNDS, TEXT_STYLES, TRANSFORM_PROPS } from './types.ts'

export const MAX_LAYERS = 24
export const MAX_SEGMENTS = 64
export const MAX_EMPHASES = 24
export const MAX_SOUND_CUES = 64
export const MAX_BLADES = 50
export const MAX_KEYFRAMES = 32
export const MAX_TEXT_LENGTH = 120
export const MIN_CLIP_SECONDS = 5
export const MIN_SCALE = 0.05
export const MAX_SCALE = 8
export const MAX_ROTATION = 360
export const MIN_GAIN_DB = -30
export const MAX_GAIN_DB = 20
/** Positions may leave the 1080x1920 frame (slide-ins), but not without bound. */
const MAX_OFFSET = 5000
const MAX_PIXELS = 8000
/** A layer's box times its largest scale must stay a sane ffmpeg scale target. */
export const MAX_RENDER_PIXELS = 8192
/** Frames ffmpeg holds per video layer, and for all of them together: caps memory, not just each side. */
export const MAX_LAYER_AREA = 4096 * 4096
export const MAX_TOTAL_AREA = 3 * MAX_LAYER_AREA
const megapixels = (area: number): string => `${(area / 1e6).toFixed(1)} Mpx`
/** Seconds of horizontal source a project may span; clips are cut from short exports. */
export const MAX_SOURCE_SECONDS = 600
const MIN_CROP = 0.01
/** No control characters, braces or backslashes: they would become ASS override tags or line breaks. */
const ASS_SAFE = /^[^\x00-\x1f\x7f{}\\]*$/
const ASS_SAFE_MESSAGE = 'Text cannot contain control characters, braces or backslashes'
const EPSILON = 1e-9
const LEGACY_KINDS = ['blur', 'blurzoom', 'crop', 'zoom', 'facecam', 'pip', 'reaction'] as const

/** Plain token: safe in file names, filter labels and ASS names. */
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'Layer ids are letters, digits, - and _ (max 32)')
const seconds = z.number().nonnegative()

const spanSchema = z
  .strictObject({ start: seconds, end: seconds })
  .refine((span) => span.end > span.start, { message: 'A span must end after it starts' })

const fraction = z.number().min(0).max(1)
const regionSchema = z
  .strictObject({ x: fraction, y: fraction, width: z.number().min(MIN_CROP).max(1), height: z.number().min(MIN_CROP).max(1) })
  .refine((r) => r.x + r.width <= 1 + EPSILON && r.y + r.height <= 1 + EPSILON, {
    message: 'The crop must fit inside the source frame',
  })

const keyframesSchema = (value: z.ZodNumber) =>
  z
    .array(z.strictObject({ t: seconds, value, ease: z.enum(EASES) }))
    .min(1)
    .max(MAX_KEYFRAMES)
    .refine((kfs) => kfs.every((kf, i) => i === 0 || kf.t > (kfs[i - 1]?.t ?? 0)), {
      message: 'Keyframes must be in strictly increasing time',
    })

const animatable = (value: z.ZodNumber) => z.union([value, keyframesSchema(value)])

const transformSchema = z.strictObject({
  x: animatable(z.number().min(-MAX_OFFSET).max(MAX_OFFSET)),
  y: animatable(z.number().min(-MAX_OFFSET).max(MAX_OFFSET)),
  scale: animatable(z.number().min(MIN_SCALE).max(MAX_SCALE)),
  rotation: animatable(z.number().min(-MAX_ROTATION).max(MAX_ROTATION)),
  opacity: animatable(z.number().min(0).max(1)),
})

const pixels = z.number().gt(0).max(MAX_PIXELS)
const layerBase = {
  id: idSchema,
  name: z.string().trim().min(1).max(60).regex(ASS_SAFE, ASS_SAFE_MESSAGE),
  visible: spanSchema.nullable(),
  locked: z.boolean(),
}

const videoLayerSchema = z.strictObject({
  ...layerBase,
  kind: z.literal('video'),
  track: z.enum(['V1', 'V2']),
  crop: regionSchema,
  box: z.strictObject({ width: pixels, height: pixels }),
  fit: z.enum(['cover', 'contain']),
  border: z.strictObject({ px: z.number().int().min(1).max(40), color: z.enum(['white', 'yellow']) }).nullable(),
  transform: transformSchema,
})

const backdropLayerSchema = z.strictObject({
  ...layerBase,
  kind: z.literal('backdrop'),
  crop: regionSchema,
  blur: z.number().min(0).max(100),
})

const shapeLayerSchema = z.strictObject({
  ...layerBase,
  kind: z.literal('rect'),
  box: z.strictObject({
    x: z.number().min(-MAX_OFFSET).max(MAX_OFFSET),
    y: z.number().min(-MAX_OFFSET).max(MAX_OFFSET),
    width: pixels,
    height: pixels,
  }),
  color: z.enum(SHAPE_COLORS),
})

const sameTimes = (a: unknown, b: unknown): boolean =>
  !Array.isArray(a) || !Array.isArray(b) || (a.length === b.length && a.every((kf, i) => kf.t === b[i]?.t))

/** ASS can only move a text (\move between two points): no animated scale or rotation. */
const textLayerSchema = z
  .strictObject({
    ...layerBase,
    kind: z.literal('text'),
    text: z.string().trim().min(1).max(MAX_TEXT_LENGTH).regex(ASS_SAFE, ASS_SAFE_MESSAGE),
    style: z.enum(TEXT_STYLES),
    upper: z.boolean(),
    transform: transformSchema,
  })
  .superRefine((layer, ctx) => {
    const { x, y, scale, rotation } = layer.transform
    if (Array.isArray(scale) || Array.isArray(rotation)) {
      ctx.addIssue({ code: 'custom', message: 'A text cannot animate scale or rotation', path: ['transform'] })
    }
    if ([x, y].some((prop) => Array.isArray(prop) && prop.length > 2)) {
      ctx.addIssue({ code: 'custom', message: 'A text moves between at most two keyframes', path: ['transform'] })
    }
    if (!sameTimes(x, y)) {
      ctx.addIssue({ code: 'custom', message: 'A moving text needs x and y keyframes at the same times', path: ['transform'] })
    }
  })

const layerSchema = z.discriminatedUnion('kind', [backdropLayerSchema, videoLayerSchema, shapeLayerSchema, textLayerSchema])

const baseProjectSchema = z.strictObject({
  version: z.literal(2),
  revision: z.number().int().nonnegative(),
  source: z
    .strictObject({
      width: z.number().int().positive().max(MAX_PIXELS),
      height: z.number().int().positive().max(MAX_PIXELS),
      fps: z.number().min(1).max(240),
      start: seconds,
      end: seconds,
    })
    .refine((source) => source.end > source.start, { message: 'The source must end after it starts' })
    .refine((source) => source.end - source.start <= MAX_SOURCE_SECONDS, {
      message: `The source can span at most ${MAX_SOURCE_SECONDS} s`,
    }),
  segments: z
    .array(z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'Segment ids are letters, digits, - and _ (max 32)'), source: spanSchema }))
    .min(1, 'A clip needs at least 1 segment')
    .max(MAX_SEGMENTS),
  blades: z.array(seconds).max(MAX_BLADES),
  layers: z.array(layerSchema).max(MAX_LAYERS),
  audio: z.strictObject({
    gainDb: z.number().min(MIN_GAIN_DB).max(MAX_GAIN_DB),
    muted: z.boolean(),
    cues: z.array(z.strictObject({ at: seconds, sound: z.enum(SOUNDS) })).max(MAX_SOUND_CUES).optional(),
  }),
  finish: z.strictObject({
    subtitles: z.boolean(),
    signature: z.boolean(),
    punchIn: z.boolean(),
    loop: z.boolean(),
    zoomCuts: z.boolean().optional(),
    hookSlot: z.strictObject({
      x: z.number().min(0).max(1080),
      y: z.number().min(0).max(1920),
      style: z.enum(['hook', 'label']),
    }),
  }),
  emphases: z.array(seconds).max(MAX_EMPHASES).optional(),
  preset: z.enum(['split', 'cinema', 'focus', ...LEGACY_KINDS]).nullable(),
})

type ParsedProject = z.infer<typeof baseProjectSchema>
type Issue = { readonly message: string; readonly path: (string | number)[] }

const keyframeTimes = (layer: ParsedProject['layers'][number]): number[] =>
  'transform' in layer ? TRANSFORM_PROPS.flatMap((prop) => {
    const value = layer.transform[prop]
    return Array.isArray(value) ? value.map((kf) => kf.t) : []
  }) : []

const keyframeGaps = (layer: ParsedProject['layers'][number]): number[] =>
  'transform' in layer ? TRANSFORM_PROPS.flatMap((prop) => {
    const value = layer.transform[prop]
    return Array.isArray(value) ? value.slice(1).map((kf, i) => kf.t - (value[i]?.t ?? 0)) : []
  }) : []

const scaledArea = (layer: { box: { width: number; height: number }; transform: { scale: number | readonly { readonly value: number }[] } }): number =>
  layer.box.width * layer.box.height * peak(layer.transform.scale) ** 2

const peak = (value: number | readonly { readonly value: number }[]): number =>
  typeof value === 'number' ? value : Math.max(...value.map((kf) => kf.value))

/** ffmpeg's alpha fades cannot be chained: one fade in, then one fade out, at most. */
const FADE_PATTERNS = new Set(['0', '1', '01', '10', '010'])
const fadePattern = (keyframes: readonly { readonly value: number }[]): string =>
  keyframes.map((kf) => String(kf.value)).filter((value, i, all) => value !== all[i - 1]).join('')

/** Invariants that need the whole project: everything timed lies inside the source. */
function projectIssues(project: ParsedProject): Issue[] {
  const { source, segments, blades, layers, emphases = [], audio } = project
  const inSource = (t: number): boolean => t >= source.start && t <= source.end
  const issues: Issue[] = []
  const add = (message: string, path: (string | number)[]): void => {
    issues.push({ message, path })
  }

  segments.forEach(({ source: span }, i) => {
    if (!inSource(span.start) || !inSource(span.end)) add('Segments must lie inside the source', ['segments', i])
    if (span.end - span.start < MIN_KEPT_SECONDS - EPSILON) add(`A segment must last at least ${MIN_KEPT_SECONDS} s`, ['segments', i])
  })
  if (new Set(segments.map((s) => s.id)).size !== segments.length) add('Segment ids must be unique', ['segments'])
  if (spansDuration(segments.map((s) => s.source)) < MIN_CLIP_SECONDS) add(`A clip must last at least ${MIN_CLIP_SECONDS} s`, ['segments'])
  const extent = segments.length > 0 ? extentOf(project) : { start: 0, end: 0 }
  blades.forEach((t, i) => {
    if (t <= extent.start || t >= extent.end) add('Blades must lie strictly inside the clip', ['blades', i])
    if (i > 0 && t <= (blades[i - 1] ?? 0)) add('Blades must be sorted and unique', ['blades', i])
  })

  emphases.forEach((t, i) => {
    if (!inSource(t)) add('Emphases must lie inside the source', ['emphases', i])
  })
  const cues = audio.cues ?? []
  cues.forEach(({ at }, i) => {
    if (!inSource(at)) add('Sound cues must lie inside the source', ['audio', 'cues', i])
  })

  const ids = new Set(layers.map((layer) => layer.id))
  if (ids.size !== layers.length) add('Layer ids must be unique', ['layers'])
  layers.forEach((layer, i) => {
    if (layer.visible && (!inSource(layer.visible.start) || !inSource(layer.visible.end))) {
      add('Visibility must lie inside the source', ['layers', i, 'visible'])
    }
    if (keyframeTimes(layer).some((t) => !inSource(t))) add('Keyframes must lie inside the source', ['layers', i, 'transform'])
    if (keyframeGaps(layer).some((gap) => gap < 1 / source.fps - EPSILON)) {
      add('Keyframes must be at least one frame apart', ['layers', i, 'transform'])
    }
    if (layer.kind === 'video' && Math.max(layer.box.width, layer.box.height) * peak(layer.transform.scale) > MAX_RENDER_PIXELS) {
      add(`A scaled layer cannot exceed ${MAX_RENDER_PIXELS} px`, ['layers', i, 'box'])
    }
    if (layer.kind === 'video' && scaledArea(layer) > MAX_LAYER_AREA) {
      add(`A scaled layer cannot exceed ${megapixels(MAX_LAYER_AREA)}`, ['layers', i, 'box'])
    }
    const opacity = 'transform' in layer ? layer.transform.opacity : 1
    if (Array.isArray(opacity) && opacity.length > 1) {
      if (opacity.some((kf) => kf.value !== 0 && kf.value !== 1)) {
        add('Animated opacity can only ramp between 0 and 1', ['layers', i, 'transform', 'opacity'])
      } else if (!FADE_PATTERNS.has(fadePattern(opacity))) {
        add('Animated opacity can fade in once, then out once', ['layers', i, 'transform', 'opacity'])
      }
    }
  })
  const totalArea = layers.reduce((sum, layer) => sum + (layer.kind === 'video' ? scaledArea(layer) : 0), 0)
  if (totalArea > MAX_TOTAL_AREA) add(`All video layers together cannot exceed ${megapixels(MAX_TOTAL_AREA)}`, ['layers'])
  return issues
}

export const projectSchema = baseProjectSchema.superRefine((project, ctx) => {
  projectIssues(project).forEach(({ message, path }) => ctx.addIssue({ code: 'custom', message, path }))
})

/** Validates untrusted input into a project, throwing with the first readable reason. */
export function parseProject(input: unknown): ClipProject {
  const result = projectSchema.safeParse(upgradeProject(input))
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Invalid project')
  return result.data
}
