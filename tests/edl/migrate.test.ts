import { describe, expect, it } from 'vitest'
import { migrateLegacy, type LegacyClip } from '../../src/core/edl/migrate.ts'
import { parseProject } from '../../src/core/edl/schema.ts'
import type { Layer, VideoLayer } from '../../src/core/edl/types.ts'
import type { Layout } from '../../src/infra/vertical.ts'
import { deepFreeze } from './fixtures.ts'

const CAM = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }
const SOURCE = { width: 1920, height: 1080, fps: 30 }
const clip = (overrides: Partial<LegacyClip> = {}): LegacyClip => ({
  start: 110,
  end: 140,
  sourceStart: 100,
  sourceEnd: 160,
  cuts: [],
  subtitles: true,
  ...overrides,
})

const LAYOUTS: readonly Layout[] = [
  { kind: 'blur' },
  { kind: 'blurzoom' },
  { kind: 'crop' },
  { kind: 'zoom' },
  { kind: 'facecam', cam: CAM },
  { kind: 'reaction', cam: CAM },
  { kind: 'pip', cam: CAM },
]

const layersOf = (layout: Layout, overrides: Partial<LegacyClip> = {}): readonly Layer[] =>
  migrateLegacy(layout, clip(overrides), SOURCE).layers
const video = (layers: readonly Layer[], id: string): VideoLayer => layers.find((layer) => layer.id === id) as VideoLayer

describe('migrateLegacy — the clip', () => {
  it('keeps the source, turns range and cuts into segments, and records the format it came from', () => {
    const project = migrateLegacy({ kind: 'crop' }, clip({ cuts: [{ start: 115, end: 117 }] }), SOURCE)
    expect(project).toMatchObject({
      version: 2,
      revision: 0,
      source: { width: 1920, height: 1080, fps: 30, start: 100, end: 160 },
      segments: [
        { id: 's1', source: { start: 110, end: 115 } },
        { id: 's2', source: { start: 117, end: 140 } },
      ],
      blades: [],
      audio: { gainDb: 0, muted: false },
      preset: 'crop',
    })
  })

  it('turns signature, punch-in and loop on with the subtitles, as the current render does', () => {
    expect(migrateLegacy({ kind: 'crop' }, clip(), SOURCE).finish).toMatchObject({ subtitles: true, signature: true, punchIn: true, loop: true })
    expect(migrateLegacy({ kind: 'crop' }, clip({ subtitles: false }), SOURCE).finish).toMatchObject({
      subtitles: false,
      signature: false,
      punchIn: false,
      loop: false,
    })
  })

  it.each(LAYOUTS)('produces a valid project for $kind', (layout) => {
    const project = migrateLegacy(layout, deepFreeze(clip({ cuts: [{ start: 115, end: 117 }] })), SOURCE)
    expect(parseProject(project)).toEqual(project)
  })
})

describe('migrateLegacy — the layers', () => {
  it('blur: a blurred backdrop under the whole frame, contained', () => {
    const layers = layersOf({ kind: 'blur' })
    expect(layers.map((layer) => layer.kind)).toEqual(['backdrop', 'video'])
    expect(layers[0]).toMatchObject({ blur: 10, crop: { x: 0, y: 0, width: 1, height: 1 } })
    expect(video(layers, 'game')).toMatchObject({ fit: 'contain', box: { width: 1080, height: 1920 }, transform: { x: 540, y: 960 } })
  })

  it('blurzoom: the frame enlarged to 1404 wide and cropped back to 1080', () => {
    expect(video(layersOf({ kind: 'blurzoom' }), 'game')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 790 } })
  })

  it('crop: one covering video', () => {
    const layers = layersOf({ kind: 'crop' })
    expect(layers).toHaveLength(1)
    expect(video(layers, 'game')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 1920 }, transform: { scale: 1 } })
  })

  it('zoom: a linear push from 1 at the start, +0.0045 per output second, capped at 1.15', () => {
    expect(video(layersOf({ kind: 'zoom' }), 'game').transform.scale).toEqual([
      { t: 110, value: 1, ease: 'linear' },
      { t: 140, value: 1.135, ease: 'linear' },
    ])
    expect(video(layersOf({ kind: 'zoom' }, { start: 100, end: 160 }), 'game').transform.scale).toEqual([
      { t: 100, value: 1, ease: 'linear' },
      { t: 133.3333, value: 1.15, ease: 'linear' },
    ])
  })

  it('zoom: the push runs on output time, so cuts do not stretch it', () => {
    const scale = video(layersOf({ kind: 'zoom' }, { start: 100, end: 160, cuts: [{ start: 110, end: 120 }] }), 'game').transform.scale
    expect(scale).toEqual([
      { t: 100, value: 1, ease: 'linear' },
      { t: 143.3333, value: 1.15, ease: 'linear' },
    ])
  })

  it('facecam and reaction: the camera stacked on the gameplay', () => {
    const facecam = layersOf({ kind: 'facecam', cam: CAM })
    expect(video(facecam, 'cam')).toMatchObject({ crop: CAM, fit: 'cover', box: { width: 1080, height: 768 }, transform: { x: 540, y: 384 } })
    expect(video(facecam, 'game')).toMatchObject({ fit: 'cover', box: { width: 1080, height: 1152 }, transform: { x: 540, y: 1344 } })
    const reaction = layersOf({ kind: 'reaction', cam: CAM })
    expect(video(reaction, 'cam')).toMatchObject({ box: { width: 1080, height: 1152 }, transform: { y: 576 } })
    expect(video(reaction, 'game')).toMatchObject({ box: { width: 1080, height: 768 }, transform: { y: 1536 } })
  })

  it('pip: a 460-wide camera with a white frame, top left, over the full gameplay', () => {
    const layers = layersOf({ kind: 'pip', cam: CAM })
    expect(layers.map((layer) => layer.id)).toEqual(['game', 'cam'])
    // Camera region 480x324 px → 460x310 (even), framed by 6 px: 472x322 at (48, 170).
    expect(video(layers, 'cam')).toMatchObject({
      crop: CAM,
      fit: 'contain',
      box: { width: 460, height: 310 },
      border: { px: 6, color: 'white' },
      transform: { x: 284, y: 331 },
    })
  })
})
