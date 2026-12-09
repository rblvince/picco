import { describe, expect, it } from 'vitest'
import {
  emphasisTimes,
  focusPoint,
  REACTION_FOCUS_ID,
  reactionFocusOf,
  withEmphasis,
  withoutReactionFocus,
  withReactionFocus,
  ZOOM_CUT_SCALE,
  zoomSteps,
} from '../../src/core/edl/rhythm.ts'
import { projectSchema } from '../../src/core/edl/schema.ts'
import type { ClipProject, Segment } from '../../src/core/edl/types.ts'
import { makeProject, still, textLayer, videoLayer } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })
const zoomed = (project: ClipProject): ClipProject => ({ ...project, finish: { ...project.finish, zoomCuts: true } })
const CAM = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }

describe('zoomSteps', () => {
  it('alternates 100/112 on every jump cut, in output seconds', () => {
    const project = zoomed(makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 118, 122), seg('c', 125, 130)] }))
    expect(zoomSteps(project)).toEqual([
      { at: 5, zoom: ZOOM_CUT_SCALE },
      { at: 9, zoom: 1 },
    ])
  })

  it('keeps the frame across a razor split that does not skip time', () => {
    const project = zoomed(makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 115, 120), seg('c', 124, 130)] }))
    expect(zoomSteps(project)).toEqual([{ at: 10, zoom: ZOOM_CUT_SCALE }])
  })

  it('treats the cold open seam as a seam, not a cut: the clip proper starts at 100%', () => {
    const project = zoomed(makeProject(undefined, { segments: [seg('o', 124, 126), seg('a', 110, 115), seg('b', 120, 130)] }))
    expect(zoomSteps(project)).toEqual([{ at: 7, zoom: ZOOM_CUT_SCALE }])
  })

  it('is empty unless the project asks for zoom cuts', () => {
    expect(zoomSteps(makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 118, 122)] }))).toEqual([])
  })
})

describe('emphases', () => {
  const cut = makeProject(undefined, { segments: [seg('a', 110, 115), seg('b', 120, 130)] })

  it('adds an emphasis on a shown moment, kept sorted, and takes it off when set again', () => {
    const once = withEmphasis(withEmphasis(cut, 125), 112)
    expect(once.emphases).toEqual([112, 125])
    expect(withEmphasis(once, 125.02).emphases).toEqual([112])
  })

  it('refuses an emphasis on a moment the edit cuts out', () => {
    expect(() => withEmphasis(cut, 117)).toThrow(/shown/i)
  })

  it('places each emphasis on the output, after a cold open', () => {
    const opened = makeProject(undefined, { segments: [seg('o', 124, 126), seg('a', 110, 115), seg('b', 120, 130)], emphases: [112, 125] })
    expect(emphasisTimes(opened)).toEqual([4, 12])
    expect(emphasisTimes(cut)).toEqual([])
  })

  it('validates in the schema: optional, inside the source', () => {
    expect(projectSchema.safeParse(makeProject()).success).toBe(true)
    expect(projectSchema.safeParse({ ...makeProject(), emphases: [120] }).success).toBe(true)
    expect(projectSchema.safeParse({ ...makeProject(), emphases: [170] }).success).toBe(false)
    expect(projectSchema.safeParse(zoomed(makeProject())).success).toBe(true)
  })
})

describe('focusPoint', () => {
  it('is the cam layer centre when there is one, else the frame centre', () => {
    expect(focusPoint(makeProject())).toEqual({ x: 540, y: 960 })
    const split = makeProject([videoLayer('game'), videoLayer('cam', { transform: still({ x: 540, y: 380 }) })])
    expect(focusPoint(split)).toEqual({ x: 540, y: 380 })
  })

  it('is the game picture centre when the picture sits above the chat panel', () => {
    const cinema = makeProject([videoLayer('game', { transform: still({ x: 540, y: 580 }) })])
    expect(focusPoint(cinema)).toEqual({ x: 540, y: 580 })
  })
})

describe('reaction focus (Cinema → Focus → Cinema)', () => {
  const cinema = makeProject([videoLayer('game')])

  it('lays the cam full frame on top while the reaction plays, then hands back the layout', () => {
    const next = withReactionFocus(cinema, CAM, { start: 120, end: 122.5 })
    const layer = next.layers.at(-1)
    expect(layer?.id).toBe(REACTION_FOCUS_ID)
    expect(layer?.kind === 'video' && layer.crop).toEqual(CAM)
    expect(layer?.kind === 'video' && layer.box).toEqual({ width: 1080, height: 1920 })
    expect(layer?.visible).toEqual({ start: 120, end: 122.5 })
    expect(reactionFocusOf(next)).toEqual({ start: 120, end: 122.5 })
    expect(projectSchema.safeParse(next).success).toBe(true)
  })

  it('replaces the one already there and goes away cleanly', () => {
    const twice = withReactionFocus(withReactionFocus(cinema, CAM, { start: 120, end: 122 }), CAM, { start: 125, end: 127 })
    expect(twice.layers.filter((l) => l.id === REACTION_FOCUS_ID)).toHaveLength(1)
    expect(withoutReactionFocus(twice).layers).toEqual(cinema.layers)
    expect(reactionFocusOf(cinema)).toBeNull()
  })

  it('stays under the texts, so the hook still reads', () => {
    const texts = makeProject([videoLayer('game'), textLayer('hook')])
    expect(withReactionFocus(texts, CAM, { start: 120, end: 122 }).layers.map((l) => l.id)).toEqual(['game', REACTION_FOCUS_ID, 'hook'])
  })
})
