import { describe, expect, it } from 'vitest'
import { LAYOUT_HINTS, LAYOUT_KINDS, LAYOUT_LABELS, MIN_CLIP_SECONDS, STATUS_LABELS, layoutInput, usesCam } from '../../web/src/lib/labels.ts'
import { clipHref, parseRoute, runHref } from '../../web/src/lib/route.ts'

describe('route hrefs', () => {
  it('builds run and clip links that parse back to the same route', () => {
    expect(parseRoute(runHref('run 1'))).toEqual(parseRoute('#/runs/run%201'))
    expect(parseRoute(clipHref('run1', 3))).toMatchObject({ id: 'run1', clip: 3 })
  })
})

describe('labels', () => {
  it('names every layout and review status in Italian', () => {
    expect(Object.keys(LAYOUT_LABELS).sort()).toEqual(['blur', 'blurzoom', 'crop', 'facecam', 'none', 'pip', 'reaction', 'zoom'])
    expect(Object.keys(LAYOUT_HINTS).sort()).toEqual(Object.keys(LAYOUT_LABELS).sort())
    expect([...LAYOUT_KINDS].sort()).toEqual(Object.keys(LAYOUT_LABELS).sort())
    expect(STATUS_LABELS).toEqual({ pending: 'Da rivedere', approved: 'Approvata', rejected: 'Scartata' })
    expect(MIN_CLIP_SECONDS).toBe(5)
  })
})

describe('layoutInput', () => {
  const cam = { x: 0.6, y: 0.1, width: 0.3, height: 0.3 }

  it('attaches the camera region only to the layouts that use it', () => {
    expect(['facecam', 'pip', 'reaction'].every((kind) => usesCam(kind as never))).toBe(true)
    expect(['blur', 'blurzoom', 'crop', 'zoom', 'none'].some((kind) => usesCam(kind as never))).toBe(false)
    expect(layoutInput('pip', cam)).toEqual({ kind: 'pip', cam })
    expect(layoutInput('reaction', cam)).toEqual({ kind: 'reaction', cam })
    expect(layoutInput('zoom', cam)).toEqual({ kind: 'zoom' })
  })
})

