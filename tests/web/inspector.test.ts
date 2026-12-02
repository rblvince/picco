import { describe, expect, it } from 'vitest'
import { setProperty } from '../../src/core/edl/ops.ts'
import {
  fieldsFor,
  fromDisplay,
  propertyAt,
  addShape,
  addText,
  setBorder,
  setBox,
  setVisible,
  toggleKey,
  toDisplay,
  tryEdit,
} from '../../web/src/lib/editor/inspector.ts'
import { makeProject, rectLayer, still, textLayer, videoLayer } from '../edl/fixtures.ts'

const T = 110

describe('fieldsFor', () => {
  it('gives a video every transform field, all animatable', () => {
    expect(fieldsFor(videoLayer('game')).map((f) => [f.prop, f.animatable])).toEqual([
      ['x', true],
      ['y', true],
      ['scale', true],
      ['rotation', true],
      ['opacity', true],
    ])
  })

  it('keeps scale and rotation of a text constant', () => {
    const fields = fieldsFor(textLayer('hook'))
    expect(fields.find((f) => f.prop === 'scale')?.animatable).toBe(false)
    expect(fields.find((f) => f.prop === 'rotation')?.animatable).toBe(false)
    expect(fields.find((f) => f.prop === 'x')?.animatable).toBe(true)
  })

  it('has no transform fields for a shape', () => {
    expect(fieldsFor(rectLayer('bar'))).toEqual([])
  })
})

describe('display units', () => {
  it('shows scale and opacity as percentages and back', () => {
    expect(toDisplay('scale', 1.25)).toBe(125)
    expect(toDisplay('opacity', 0.5)).toBe(50)
    expect(fromDisplay('scale', 80)).toBeCloseTo(0.8, 6)
    expect(toDisplay('x', 540)).toBe(540)
  })

  it('clamps an input to the allowed range', () => {
    expect(fromDisplay('opacity', 140)).toBe(1)
    expect(fromDisplay('scale', 1)).toBe(0.05)
    expect(fromDisplay('rotation', -999)).toBe(-360)
  })
})

describe('propertyAt', () => {
  it('reads a constant as not animated', () => {
    expect(propertyAt(videoLayer('game'), 'x', T, 30)).toEqual({ value: 540, animated: false, keyframe: null })
  })

  it('reads keyframes, and the one under the playhead', () => {
    const layer = videoLayer('game', { transform: still({ x: [{ t: 100, value: 0, ease: 'linear' }, { t: 120, value: 200, ease: 'easeIn' }] }) })
    expect(propertyAt(layer, 'x', T, 30)).toMatchObject({ value: 100, animated: true, keyframe: null })
    expect(propertyAt(layer, 'x', 120.01, 30).keyframe).toEqual({ t: 120, value: 200, ease: 'easeIn' })
  })
})

describe('tryEdit', () => {
  it('returns the edited project when it stays valid', () => {
    const project = makeProject()
    const result = tryEdit(project, (p) => setProperty(p, 'game', 'x', 300, T))
    expect(result.ok && result.project.layers[0]).toMatchObject({ transform: { x: 300 } })
  })

  it('refuses an edit the schema would reject, with its reason', () => {
    const project = makeProject([textLayer('hook')])
    const result = tryEdit(project, (p) => ({
      ...p,
      layers: p.layers.map((l) => (l.kind === 'text' ? { ...l, transform: { ...l.transform, scale: [{ t: T, value: 1, ease: 'linear' as const }] } } : l)),
    }))
    expect(result).toEqual({ ok: false, message: expect.stringContaining('scale') })
  })

  it('turns a thrown edit error into a refusal', () => {
    const project = makeProject([videoLayer('cam', { locked: true })])
    const result = tryEdit(project, (p) => setProperty(p, 'cam', 'x', 1, T))
    expect(result.ok).toBe(false)
  })
})

describe('setVisible and setBorder', () => {
  it('sets or clears the visibility span', () => {
    const project = makeProject()
    const shown = setVisible(project, 'game', { start: 105, end: 115 })
    expect(shown.layers[0]?.visible).toEqual({ start: 105, end: 115 })
    expect(setVisible(shown, 'game', null).layers[0]?.visible).toBeNull()
  })

  it('sets the border of a video layer only', () => {
    const project = makeProject([videoLayer('game'), rectLayer('bar')])
    expect(setBorder(project, 'game', { px: 6, color: 'yellow' }).layers[0]).toMatchObject({ border: { px: 6, color: 'yellow' } })
    expect(setBorder(project, 'bar', null)).toBe(project)
  })
})

describe('toggleKey', () => {
  it('toggles one property of a video', () => {
    const next = toggleKey(makeProject(), 'game', 'x', T)
    expect(next.layers[0]).toMatchObject({ transform: { x: [{ t: T, value: 540 }], y: 960 } })
  })

  it('keys x and y of a text together, so the text stays valid', () => {
    const project = makeProject([textLayer('hook')])
    const keyed = toggleKey(project, 'hook', 'y', T)
    expect(tryEdit(project, () => keyed).ok).toBe(true)
    expect(keyed.layers[0]).toMatchObject({ transform: { x: [{ t: T }], y: [{ t: T }] } })
    expect(toggleKey(keyed, 'hook', 'x', T).layers[0]).toMatchObject({ transform: { x: 540, y: 300 } })
  })
})

describe('adding texts and shapes', () => {
  it('adds a text on top, visible from the playhead, with a fresh valid id', () => {
    const project = makeProject([videoLayer('game'), textLayer('text-1')])
    const { project: next, id } = addText(project, T)
    expect(id).toBe('text-2')
    expect(next.layers.at(-1)).toMatchObject({ id, kind: 'text', visible: { start: T, end: project.range.end } })
    expect(tryEdit(project, () => next).ok).toBe(true)
  })

  it('adds a full-width yellow bar on top', () => {
    const { project: next, id } = addShape(makeProject())
    expect(next.layers.at(-1)).toMatchObject({ id: 'rect-1', kind: 'rect', color: 'yellow', box: { width: 1080 } })
    expect(id).toBe('rect-1')
    expect(tryEdit(makeProject(), () => next).ok).toBe(true)
  })

  it('edits one side of a shape box, and leaves other layers alone', () => {
    const project = makeProject([videoLayer('game'), rectLayer('bar')])
    expect(setBox(project, 'bar', { height: 40 }).layers[1]).toMatchObject({ box: { x: 0, y: 760, width: 1080, height: 40 } })
    expect(setBox(project, 'game', { height: 40 })).toBe(project)
  })
})
