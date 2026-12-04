import { describe, expect, it } from 'vitest'
import {
  editorAction,
  frameStep,
  layerKeyframes,
  nextShuttle,
  restoreCut,
  rulerTicks,
  segmentAt,
  snap,
  snapTargets,
  timeAt,
  type KeyInput,
  targetOwnsKey,
} from '../../web/src/lib/editor/timeline.ts'
import { gapsOf } from '../../src/core/edl/segments.ts'
import { cutsOf, makeProject, still, videoLayer } from '../edl/fixtures.ts'

const key = (k: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...extra,
})

describe('timeAt', () => {
  it('maps a pointer position on the track to source seconds, clamped', () => {
    const view = { start: 100, end: 160 }
    expect(timeAt(150, { left: 0, width: 600 }, view)).toBe(115)
    expect(timeAt(-20, { left: 0, width: 600 }, view)).toBe(100)
    expect(timeAt(900, { left: 0, width: 600 }, view)).toBe(160)
    expect(timeAt(50, { left: 0, width: 0 }, view)).toBe(100)
  })
})

describe('snapping', () => {
  const project = makeProject(
    [
      videoLayer('cam', {
        transform: still({
          x: [
            { t: 112, value: 0, ease: 'linear' },
            { t: 126, value: 9, ease: 'linear' },
          ],
        }),
      }),
    ],
    { ...cutsOf([{ start: 115, end: 120 }]), blades: [130] },
  )
  const buckets = [
    { start: 100, messages: 1 },
    { start: 105, messages: 9 },
    { start: 110, messages: 2 },
    { start: 115, messages: 4 },
    { start: 120, messages: 3 },
  ]

  it('gathers peak, range, cut edges, blades, keyframes and chat maxima, sorted once', () => {
    expect(snapTargets(project, { peakAt: 124, buckets, bucketSeconds: 5 })).toEqual([107.5, 110, 112, 115, 117.5, 120, 124, 126, 130, 140])
  })

  it('snaps within 8 px and leaves the time alone further away', () => {
    const targets = [110, 124]
    // 0.1 s per pixel: 8 px are 0.8 s
    expect(snap(123.5, targets, 0.1)).toBe(124)
    expect(snap(122.9, targets, 0.1)).toBe(122.9)
    expect(snap(109.5, [], 0.1)).toBe(109.5)
  })
})

describe('segmentAt', () => {
  it('finds the blade segment under the playhead', () => {
    const project = makeProject(undefined, { blades: [118, 125] })
    expect(segmentAt(project, 120)).toEqual({ start: 118, end: 125 })
    expect(segmentAt(project, 111)).toEqual({ start: 110, end: 118 })
    expect(segmentAt(project, 150)).toBeNull()
  })
})

describe('shuttle', () => {
  it('goes forward, doubles on a second L, reverses with J and stops with K', () => {
    expect(nextShuttle(0, 'l')).toBe(1)
    expect(nextShuttle(1, 'l')).toBe(2)
    expect(nextShuttle(2, 'l')).toBe(2)
    expect(nextShuttle(2, 'j')).toBe(-1)
    expect(nextShuttle(-1, 'j')).toBe(-2)
    expect(nextShuttle(-2, 'k')).toBe(0)
    expect(nextShuttle(-2, 'l')).toBe(1)
  })
})

describe('frameStep', () => {
  it('moves one frame, or half a second with shift, inside the source', () => {
    const project = makeProject()
    const frame = 1 / project.source.fps
    expect(frameStep(project, 120, 1, false)).toBeCloseTo(120 + frame)
    expect(frameStep(project, 120, -1, true)).toBe(119.5)
    expect(frameStep(project, project.source.start, -1, false)).toBe(project.source.start)
    expect(frameStep(project, project.source.end, 1, true)).toBe(project.source.end)
  })
})

describe('editorAction', () => {
  it('reads Q and W as ripple trims of the start and end', () => {
    expect(editorAction(key('q'))).toEqual({ kind: 'trim', edge: 'start' })
    expect(editorAction(key('w'))).toEqual({ kind: 'trim', edge: 'end' })
  })

  it('maps the editing keys', () => {
    expect(editorAction(key(' ', { code: 'Space' }))).toEqual({ kind: 'toggle' })
    expect(editorAction(key('j'))).toEqual({ kind: 'shuttle', key: 'j' })
    expect(editorAction(key('L', { shiftKey: true }))).toEqual({ kind: 'shuttle', key: 'l' })
    expect(editorAction(key('i'))).toEqual({ kind: 'in' })
    expect(editorAction(key('o'))).toEqual({ kind: 'out' })
    expect(editorAction(key('b'))).toEqual({ kind: 'blade' })
    expect(editorAction(key('Backspace'))).toEqual({ kind: 'ripple' })
    expect(editorAction(key('Delete'))).toEqual({ kind: 'ripple' })
    expect(editorAction(key('ArrowLeft'))).toEqual({ kind: 'step', direction: -1, big: false })
    expect(editorAction(key('ArrowRight', { shiftKey: true }))).toEqual({ kind: 'step', direction: 1, big: true })
  })

  it('reads undo/redo with the command key and neighbour clips with option, by physical key', () => {
    expect(editorAction(key('z', { metaKey: true }))).toEqual({ kind: 'undo' })
    expect(editorAction(key('z', { ctrlKey: true }))).toEqual({ kind: 'undo' })
    expect(editorAction(key('Z', { metaKey: true, shiftKey: true }))).toEqual({ kind: 'redo' })
    expect(editorAction(key('∆', { code: 'KeyJ', altKey: true }))).toEqual({ kind: 'nextClip' })
    expect(editorAction(key('˚', { code: 'KeyK', altKey: true }))).toEqual({ kind: 'prevClip' })
  })

  it('ignores unrelated keys and other modifier combinations', () => {
    expect(editorAction(key('x'))).toBeNull()
    expect(editorAction(key('b', { metaKey: true }))).toBeNull()
    expect(editorAction(key('z'))).toBeNull()
  })
})

describe('restoreCut', () => {
  it('puts a removed span back, leaving the other cuts alone', () => {
    const project = makeProject(undefined, cutsOf([{ start: 115, end: 120 }, { start: 130, end: 132 }]))
    expect(gapsOf(restoreCut(project, { start: 115, end: 120 }))).toEqual([{ start: 130, end: 132 }])
    expect(restoreCut(project, { start: 1, end: 2 })).toBe(project)
  })
})

describe('layerKeyframes', () => {
  it('lists the keyframe times of a layer once, in order', () => {
    const layer = videoLayer('cam', {
      transform: still({
        x: [
          { t: 126, value: 9, ease: 'linear' },
          { t: 112, value: 0, ease: 'linear' },
        ],
        opacity: [{ t: 112, value: 1, ease: 'linear' }],
      }),
    })
    expect(layerKeyframes(layer)).toEqual([112, 126])
    expect(layerKeyframes(videoLayer('game'))).toEqual([])
  })
})

describe('rulerTicks', () => {
  it('picks a step that keeps the labels apart and starts on a round second', () => {
    expect(rulerTicks({ start: 101, end: 130 })).toEqual([105, 110, 115, 120, 125, 130])
    expect(rulerTicks({ start: 0, end: 120 })).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120])
    expect(rulerTicks({ start: 0, end: 600 })[1]).toBe(60)
  })
})

describe('targetOwnsKey', () => {
  const target = { tag: 'DIV', type: '', editable: false, arrows: false, cuts: false }

  it('leaves every key to typing targets', () => {
    expect(targetOwnsKey({ ...target, tag: 'INPUT', type: 'text' }, 'KeyB')).toBe(true)
    expect(targetOwnsKey({ ...target, tag: 'INPUT', type: 'number' }, 'ArrowUp')).toBe(true)
    expect(targetOwnsKey({ ...target, tag: 'TEXTAREA' }, 'Space')).toBe(true)
    expect(targetOwnsKey({ ...target, editable: true }, 'Space')).toBe(true)
  })

  it('keeps the editing keys alive on checkboxes, sliders and selects, which only use their own keys', () => {
    const checkbox = { ...target, tag: 'INPUT', type: 'checkbox' }
    expect(targetOwnsKey(checkbox, 'Space')).toBe(true)
    expect(targetOwnsKey(checkbox, 'KeyJ')).toBe(false)
    expect(targetOwnsKey(checkbox, 'ArrowLeft')).toBe(false)
    const slider = { ...target, tag: 'INPUT', type: 'range' }
    expect(targetOwnsKey(slider, 'ArrowLeft')).toBe(true)
    expect(targetOwnsKey(slider, 'Space')).toBe(false)
    expect(targetOwnsKey(slider, 'KeyB')).toBe(false)
    const select = { ...target, tag: 'SELECT' }
    expect(targetOwnsKey(select, 'ArrowDown')).toBe(true)
    expect(targetOwnsKey(select, 'Enter')).toBe(true)
    expect(targetOwnsKey(select, 'KeyI')).toBe(false)
  })

  it('leaves Space and Enter to buttons, but not the editing letters', () => {
    expect(targetOwnsKey({ ...target, tag: 'BUTTON' }, 'Space')).toBe(true)
    expect(targetOwnsKey({ ...target, tag: 'BUTTON' }, 'KeyI')).toBe(false)
  })

  it('leaves Canc to the transcript, where it cuts the selected words', () => {
    expect(targetOwnsKey({ ...target, tag: 'BUTTON', cuts: true }, 'Backspace')).toBe(true)
    expect(targetOwnsKey({ ...target, tag: 'BUTTON', cuts: true }, 'Delete')).toBe(true)
    expect(targetOwnsKey({ ...target, tag: 'BUTTON', cuts: true }, 'KeyJ')).toBe(false)
  })

  it('leaves the arrows to controls that move with them', () => {
    expect(targetOwnsKey({ ...target, arrows: true }, 'ArrowLeft')).toBe(true)
    expect(targetOwnsKey({ ...target, arrows: true }, 'KeyB')).toBe(false)
    expect(targetOwnsKey(target, 'ArrowLeft')).toBe(false)
  })
})
