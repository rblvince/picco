import { describe, expect, it } from 'vitest'
import {
  addLayer,
  blade,
  bladeSegments,
  EdlError,
  moveLayer,
  removeBlade,
  removeLayer,
  rippleDelete,
  setAudio,
  setFinish,
  setKeyframeEase,
  setProperty,
  setRange,
  toggleKeyframe,
  updateLayer,
} from '../../src/core/edl/ops.ts'
import { projectSchema } from '../../src/core/edl/schema.ts'
import type { ClipProject, VideoLayer } from '../../src/core/edl/types.ts'
import { extentOf, gapsOf } from '../../src/core/edl/segments.ts'
import { deepFreeze, makeProject, rectLayer, still, textLayer, videoLayer } from './fixtures.ts'

const frozen = (project: ClipProject = makeProject()): ClipProject => deepFreeze(structuredClone(project))
const layer = (project: ClipProject, id: string) => project.layers.find((l) => l.id === id)
const video = (project: ClipProject, id: string) => layer(project, id) as VideoLayer

describe('layers', () => {
  it('adds a layer on top or at an index, refusing duplicate ids', () => {
    const project = frozen()
    const top = addLayer(project, textLayer('title'))
    expect(top.layers.map((l) => l.id)).toEqual(['game', 'title'])
    expect(addLayer(project, rectLayer('bg'), 0).layers.map((l) => l.id)).toEqual(['bg', 'game'])
    expect(() => addLayer(project, rectLayer('game'))).toThrow(EdlError)
  })

  it('removes and reorders layers, failing loudly on unknown ids', () => {
    const project = frozen(makeProject([videoLayer('a'), videoLayer('b'), videoLayer('c')]))
    expect(removeLayer(project, 'b').layers.map((l) => l.id)).toEqual(['a', 'c'])
    expect(moveLayer(project, 'a', 2).layers.map((l) => l.id)).toEqual(['b', 'c', 'a'])
    expect(moveLayer(project, 'c', -5).layers.map((l) => l.id)).toEqual(['c', 'a', 'b'])
    expect(() => removeLayer(project, 'zzz')).toThrow(/zzz/)
  })

  it('updates a layer through a mapper but never lets it change id or kind', () => {
    const project = frozen()
    const moved = updateLayer(project, 'game', (l) => ({ ...l, name: 'Gioco' }))
    expect(layer(moved, 'game')?.name).toBe('Gioco')
    expect(() => updateLayer(project, 'game', (l) => ({ ...l, id: 'other' }))).toThrow(EdlError)
    expect(() => updateLayer(project, 'game', () => rectLayer('game'))).toThrow(EdlError)
  })

  it('refuses to edit a locked layer', () => {
    const project = frozen(makeProject([videoLayer('game', { locked: true })]))
    expect(() => setProperty(project, 'game', 'x', 10, 120)).toThrow(/locked/)
    expect(updateLayer(project, 'game', (l) => ({ ...l, locked: false })).layers[0]?.locked).toBe(false)
  })
})

describe('setProperty', () => {
  it('replaces a constant', () => {
    expect(video(setProperty(frozen(), 'game', 'x', 300, 120), 'game').transform.x).toBe(300)
  })

  it('on a keyframed property, updates the keyframe at t or inserts one in order', () => {
    const x = [{ t: 110, value: 0, ease: 'linear' as const }, { t: 130, value: 100, ease: 'easeOut' as const }]
    const project = frozen(makeProject([videoLayer('game', { transform: still({ x }) })]))
    expect(video(setProperty(project, 'game', 'x', 50, 130), 'game').transform.x).toEqual([x[0], { t: 130, value: 50, ease: 'easeOut' }])
    expect(video(setProperty(project, 'game', 'x', 7, 120), 'game').transform.x).toEqual([x[0], { t: 120, value: 7, ease: 'linear' }, x[1]])
  })

  it('treats times within half a frame as the same keyframe', () => {
    const x = [{ t: 120, value: 0, ease: 'linear' as const }]
    const project = frozen(makeProject([videoLayer('game', { transform: still({ x }) })]))
    expect(video(setProperty(project, 'game', 'x', 9, 120.01), 'game').transform.x).toEqual([{ t: 120, value: 9, ease: 'linear' }])
  })

  it('refuses layers without a transform', () => {
    expect(() => setProperty(frozen(makeProject([rectLayer('r')])), 'r', 'x', 1, 120)).toThrow(/transform/)
  })
})

describe('toggleKeyframe', () => {
  it('turns a constant into a keyframe holding the current value', () => {
    expect(video(toggleKeyframe(frozen(), 'game', 'scale', 120, 1), 'game').transform.scale).toEqual([{ t: 120, value: 1, ease: 'linear' }])
  })

  it('removes the keyframe at t, and falls back to a constant when it was the last', () => {
    const scale = [{ t: 115, value: 1, ease: 'linear' as const }, { t: 125, value: 2, ease: 'linear' as const }]
    const project = frozen(makeProject([videoLayer('game', { transform: still({ scale }) })]))
    const one = toggleKeyframe(project, 'game', 'scale', 125, 2)
    expect(video(one, 'game').transform.scale).toEqual([scale[0]])
    expect(video(toggleKeyframe(one, 'game', 'scale', 115, 1), 'game').transform.scale).toBe(1)
  })

  it('changes the ease of an existing keyframe only', () => {
    const scale = [{ t: 115, value: 1, ease: 'linear' as const }]
    const project = frozen(makeProject([videoLayer('game', { transform: still({ scale }) })]))
    expect(video(setKeyframeEase(project, 'game', 'scale', 115, 'easeInOut'), 'game').transform.scale).toEqual([{ ...scale[0], ease: 'easeInOut' }])
    expect(() => setKeyframeEase(project, 'game', 'scale', 118, 'hold')).toThrow(/No keyframe/)
  })
})

describe('range and blades', () => {
  it('trims inside the source, ignoring a trim that would leave less than 5 s', () => {
    const project = frozen()
    expect(extentOf(setRange(project, { start: 90, end: 150 }))).toEqual({ start: 100, end: 150 })
    expect(setRange(project, { start: 120, end: 123 })).toBe(project)
  })

  it('adds blades in order inside the range, once', () => {
    const project = blade(blade(frozen(), 125), 115)
    expect(project.blades).toEqual([115, 125])
    expect(blade(project, 125)).toBe(project)
    expect(blade(project, 145)).toBe(project)
    expect(removeBlade(project, 115).blades).toEqual([125])
  })

  it('splits the range into segments at the blades', () => {
    expect(bladeSegments(blade(blade(frozen(), 125), 115))).toEqual([
      { start: 110, end: 115 },
      { start: 115, end: 125 },
      { start: 125, end: 140 },
    ])
  })

  it('ripple-deletes a segment into a cut and drops the blades it consumed', () => {
    const project = blade(blade(frozen(), 125), 115)
    const cut = rippleDelete(project, { start: 115, end: 125 })
    expect(gapsOf(cut)).toEqual([{ start: 115, end: 125 }])
    expect(cut.blades).toEqual([])
  })

  it('ignores a ripple delete that would leave less than 5 s', () => {
    const project = frozen()
    expect(rippleDelete(project, { start: 112, end: 139 })).toBe(project)
  })
})

describe('finish and audio', () => {
  it('patches finish and audio, clamping the gain', () => {
    const project = frozen()
    expect(setFinish(project, { loop: false }).finish.loop).toBe(false)
    expect(setAudio(project, { gainDb: 99 }).audio).toEqual({ gainDb: 20, muted: false })
  })
})

describe('immutability and validity', () => {
  it('every operation leaves the input untouched and returns a valid project', () => {
    const project = frozen(makeProject([videoLayer('game'), textLayer('title')]))
    const results = [
      setProperty(project, 'game', 'scale', 1.5, 120),
      toggleKeyframe(project, 'game', 'x', 120, 540),
      rippleDelete(blade(project, 120), { start: 110, end: 120 }),
      moveLayer(project, 'title', 0),
    ]
    results.forEach((result) => {
      expect(result).not.toBe(project)
      expect(projectSchema.safeParse(result).success).toBe(true)
    })
  })
})

describe('ops never produce a project the schema refuses (review)', () => {
  it('refuses keyframes a text cannot render', () => {
    const project = frozen(makeProject([textLayer('title')]))
    expect(() => toggleKeyframe(project, 'title', 'scale', 120, 1)).toThrow(EdlError)
    const two = toggleKeyframe(toggleKeyframe(project, 'title', 'x', 112, 540), 'title', 'x', 114, 600)
    expect(() => toggleKeyframe(two, 'title', 'x', 116, 700)).toThrow(EdlError)
  })

  it('refuses out-of-bounds values, times and non-0/1 opacity ramps', () => {
    const project = frozen()
    expect(() => setProperty(project, 'game', 'scale', 100, 120)).toThrow(EdlError)
    expect(() => setProperty(project, 'game', 'x', Number.NaN, 120)).toThrow(EdlError)
    expect(() => toggleKeyframe(project, 'game', 'x', 500, 540)).toThrow(EdlError)
    const ramp = toggleKeyframe(project, 'game', 'opacity', 110, 0)
    expect(() => toggleKeyframe(ramp, 'game', 'opacity', 111, 0.5)).toThrow(/opacity/)
  })

  it('refuses to exceed the blade limit and a NaN gain', () => {
    const full = Array.from({ length: 50 }, (_, i) => 110.5 + i * 0.5)
    expect(() => blade(frozen(makeProject(undefined, { blades: full })), 139.9)).toThrow(EdlError)
    expect(() => setAudio(frozen(), { gainDb: Number.NaN })).toThrow(EdlError)
  })

  it('refuses keyframe edits on locked layers', () => {
    const project = frozen(makeProject([videoLayer('game', { locked: true })]))
    expect(() => toggleKeyframe(project, 'game', 'x', 120, 1)).toThrow(/locked/)
    expect(() => setKeyframeEase(project, 'game', 'x', 120, 'hold')).toThrow(/locked/)
  })

  it('setRange drops blades left outside and ignores NaN', () => {
    const project = blade(blade(frozen(), 115), 135)
    expect(setRange(project, { start: 120, end: 140 }).blades).toEqual([135])
    expect(setRange(project, { start: Number.NaN, end: 140 })).toBe(project)
  })

  it('rippleDelete merges with a neighbouring cut, trims the clip edge and ignores slivers', () => {
    const once = rippleDelete(frozen(), { start: 115, end: 118 })
    expect(gapsOf(rippleDelete(once, { start: 118, end: 120 }))).toEqual([{ start: 115, end: 120 }])
    expect(extentOf(rippleDelete(frozen(), { start: 105, end: 112 }))).toEqual({ start: 112, end: 140 })
    expect(rippleDelete(once, { start: 125, end: 125.1 })).toBe(once)
  })
})
