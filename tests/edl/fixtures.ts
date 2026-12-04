import { segmentsFromCuts } from '../../src/core/edl/segments.ts'
import type { ClipProject, Layer, ShapeLayer, Span, TextLayer, Transform, VideoLayer } from '../../src/core/edl/types.ts'

/** Source covers VOD 100–160 s; the clip keeps 110–140 s. */
export const SOURCE = { width: 1920, height: 1080, fps: 30, start: 100, end: 160 } as const

export const still = (overrides: Partial<Transform> = {}): Transform => ({
  x: 540,
  y: 960,
  scale: 1,
  rotation: 0,
  opacity: 1,
  ...overrides,
})

export const videoLayer = (id: string, overrides: Partial<VideoLayer> = {}): VideoLayer => ({
  id,
  name: id,
  visible: null,
  locked: false,
  kind: 'video',
  track: 'V1',
  crop: { x: 0, y: 0, width: 1, height: 1 },
  box: { width: 1080, height: 608 },
  fit: 'cover',
  border: null,
  transform: still(),
  ...overrides,
})

export const textLayer = (id: string, overrides: Partial<TextLayer> = {}): TextLayer => ({
  id,
  name: id,
  visible: null,
  locked: false,
  kind: 'text',
  text: 'Che colpo',
  style: 'hook',
  upper: true,
  transform: still({ y: 300 }),
  ...overrides,
})

export const rectLayer = (id: string, overrides: Partial<ShapeLayer> = {}): ShapeLayer => ({
  id,
  name: id,
  visible: null,
  locked: false,
  kind: 'rect',
  box: { x: 0, y: 760, width: 1080, height: 14 },
  color: 'yellow',
  ...overrides,
})

export const makeProject = (layers: readonly Layer[] = [videoLayer('game')], overrides: Partial<ClipProject> = {}): ClipProject => ({
  version: 2,
  revision: 0,
  source: SOURCE,
  segments: [{ id: 's1', source: { start: 110, end: 140 } }],
  blades: [],
  layers,
  audio: { gainDb: 0, muted: false },
  finish: {
    subtitles: true,
    signature: true,
    punchIn: true,
    loop: true,
    hookSlot: { x: 540, y: 300, style: 'hook' },
  },
  preset: null,
  ...overrides,
})

/** Deep-freezes a value so any mutation inside the code under test throws. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach((child) => deepFreeze(child))
    Object.freeze(value)
  }
  return value
}

/** The v1 way of saying an edit: a range with cuts, as the segments it keeps (fixture default range 110–140). */
export const cutsOf = (cuts: readonly Span[], range: Span = { start: 110, end: 140 }): Pick<ClipProject, 'segments'> => ({
  segments: segmentsFromCuts(range, cuts),
})

/** One segment over `range`: the v1 range with no cuts. */
export const rangeOf = (range: Span): Pick<ClipProject, 'segments'> => ({ segments: [{ id: 's1', source: range }] })
