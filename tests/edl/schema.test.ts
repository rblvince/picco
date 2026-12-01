import { describe, expect, it } from 'vitest'
import { MAX_LAYERS, parseProject, projectSchema } from '../../src/core/edl/schema.ts'
import type { ClipProject } from '../../src/core/edl/types.ts'
import { makeProject, rectLayer, still, textLayer, videoLayer } from './fixtures.ts'

const issues = (input: unknown): string[] => {
  const result = projectSchema.safeParse(input)
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

const valid = (input: unknown): boolean => projectSchema.safeParse(input).success

describe('projectSchema — accepts', () => {
  it('a project with every layer kind', () => {
    const project = makeProject([
      { id: 'bg', name: 'bg', visible: null, locked: false, kind: 'backdrop', crop: { x: 0, y: 0, width: 1, height: 1 }, blur: 10 },
      videoLayer('game'),
      videoLayer('cam', { track: 'V2', border: { px: 6, color: 'yellow' } }),
      rectLayer('divider'),
      textLayer('title'),
    ])
    expect(parseProject(project)).toEqual(project)
  })

  it('keyframes inside the source, sorted, with any ease', () => {
    const scale = [
      { t: 105, value: 1, ease: 'easeOut' as const },
      { t: 120, value: 1.2, ease: 'hold' as const },
    ]
    expect(valid(makeProject([videoLayer('game', { transform: still({ scale }) })]))).toBe(true)
  })

  it('a single keyframe, which behaves as a constant', () => {
    expect(valid(makeProject([videoLayer('game', { transform: still({ x: [{ t: 120, value: 200, ease: 'linear' }] }) })]))).toBe(true)
  })

  it('an opacity ramp between 0 and 1', () => {
    const opacity = [
      { t: 119.7, value: 0, ease: 'linear' as const },
      { t: 120, value: 1, ease: 'linear' as const },
    ]
    expect(valid(makeProject([videoLayer('pip', { transform: still({ opacity }) })]))).toBe(true)
  })

  it('a text sliding between two keyframes on x and y at the same times', () => {
    const transform = still({
      x: [{ t: 110, value: 100, ease: 'linear' }, { t: 112, value: 540, ease: 'linear' }],
      y: [{ t: 110, value: 300, ease: 'linear' }, { t: 112, value: 400, ease: 'linear' }],
    })
    expect(valid(makeProject([textLayer('title', { transform })]))).toBe(true)
  })
})

describe('projectSchema — refuses', () => {
  it('unknown fields, wrong version and negative revisions', () => {
    expect(valid({ ...makeProject(), extra: 1 })).toBe(false)
    expect(valid({ ...makeProject(), version: 2 })).toBe(false)
    expect(valid(makeProject(undefined, { revision: -1 }))).toBe(false)
  })

  it('non-finite numbers anywhere', () => {
    expect(valid(makeProject([videoLayer('game', { transform: still({ x: Number.NaN }) })]))).toBe(false)
    expect(valid(makeProject([videoLayer('game', { transform: still({ y: Number.POSITIVE_INFINITY }) })]))).toBe(false)
  })

  it('a range outside the source, inverted or shorter than 5 s', () => {
    expect(issues(makeProject(undefined, { range: { start: 90, end: 140 } }))).toContain('The range must lie inside the source')
    expect(valid(makeProject(undefined, { range: { start: 140, end: 110 } }))).toBe(false)
    expect(issues(makeProject(undefined, { range: { start: 110, end: 113 } }))).toContain('A clip must last at least 5 s')
  })

  it('cuts that leave less than 5 s', () => {
    expect(issues(makeProject(undefined, { cuts: [{ start: 112, end: 139 }] }))).toContain('After the cuts a clip must still last at least 5 s')
  })

  it('blades and visibility outside the source', () => {
    expect(valid(makeProject(undefined, { blades: [170] }))).toBe(false)
    expect(valid(makeProject([videoLayer('game', { visible: { start: 95, end: 120 } })]))).toBe(false)
  })

  it(`more than ${MAX_LAYERS} layers and duplicate ids`, () => {
    const many = Array.from({ length: MAX_LAYERS + 1 }, (_, i) => rectLayer(`r${i}`))
    expect(valid(makeProject(many))).toBe(false)
    expect(issues(makeProject([videoLayer('a'), rectLayer('a')]))).toContain('Layer ids must be unique')
  })

  it('ids that are not plain tokens', () => {
    expect(valid(makeProject([videoLayer('../etc')]))).toBe(false)
  })

  it('a crop outside the source frame', () => {
    expect(valid(makeProject([videoLayer('game', { crop: { x: 0.5, y: 0, width: 0.6, height: 1 } })]))).toBe(false)
  })

  it('keyframes unsorted, at the same time, or outside the source', () => {
    const unsorted = [{ t: 120, value: 1, ease: 'linear' as const }, { t: 115, value: 2, ease: 'linear' as const }]
    const outside = [{ t: 99, value: 1, ease: 'linear' as const }]
    expect(issues(makeProject([videoLayer('g', { transform: still({ x: unsorted }) })]))).toContain('Keyframes must be in strictly increasing time')
    expect(valid(makeProject([videoLayer('g', { transform: still({ x: outside }) })]))).toBe(false)
  })

  it('scale and rotation out of bounds', () => {
    expect(valid(makeProject([videoLayer('g', { transform: still({ scale: 0.01 }) })]))).toBe(false)
    expect(valid(makeProject([videoLayer('g', { transform: still({ rotation: 400 }) })]))).toBe(false)
  })

  it('opacity keyframes that are not a 0↔1 ramp', () => {
    const opacity = [{ t: 110, value: 0.3, ease: 'linear' as const }, { t: 111, value: 1, ease: 'linear' as const }]
    expect(issues(makeProject([videoLayer('g', { transform: still({ opacity }) })]))).toContain(
      'Animated opacity can only ramp between 0 and 1',
    )
  })

  it('opacity that fades out before fading in, or fades more than once each way', () => {
    const ramp = (...values: number[]) => values.map((value, i) => ({ t: 110 + i, value, ease: 'linear' as const }))
    const message = 'Animated opacity can fade in once, then out once'
    const issuesOf = (values: number[]) => issues(makeProject([videoLayer('g', { transform: still({ opacity: ramp(...values) }) })]))
    expect(issuesOf([1, 0, 1])).toContain(message)
    expect(issuesOf([0, 1, 0, 1])).toContain(message)
    expect(issuesOf([0, 1, 1, 0, 0])).not.toContain(message)
    expect(issuesOf([1, 0])).not.toContain(message)
  })

  it('text that ASS cannot animate: keyframed scale or rotation, x/y on different times, more than two keyframes', () => {
    const two = (a: number, b: number) => [{ t: a, value: 1, ease: 'linear' as const }, { t: b, value: 2, ease: 'linear' as const }]
    const three = [...two(110, 111), { t: 112, value: 3, ease: 'linear' as const }]
    expect(valid(makeProject([textLayer('t', { transform: still({ scale: two(110, 111) }) })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { transform: still({ rotation: two(110, 111) }) })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { transform: still({ x: two(110, 111), y: two(110, 112) }) })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { transform: still({ x: three }) })]))).toBe(false)
  })

  it('empty or too long text', () => {
    expect(valid(makeProject([textLayer('t', { text: '   ' })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { text: 'x'.repeat(121) })]))).toBe(false)
  })

  it('a gain outside -30…+20 dB', () => {
    expect(valid(makeProject(undefined, { audio: { gainDb: 25, muted: false } }))).toBe(false)
  })
})

describe('parseProject', () => {
  it('throws with the first readable reason', () => {
    const broken: ClipProject = makeProject(undefined, { range: { start: 110, end: 112 } })
    expect(() => parseProject(broken)).toThrow(/at least 5 s/)
  })
})

describe('projectSchema — render safety (review)', () => {
  it('refuses text and names that could inject ASS tags or control characters', () => {
    expect(valid(makeProject([textLayer('t', { text: 'ciao {\\b1}' })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { text: 'riga\\Nnuova' })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { text: 'a\nb' })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { name: 'x{y}' })]))).toBe(false)
    expect(valid(makeProject([textLayer('t', { text: 'Che colpo! È 100% vero?' })]))).toBe(true)
  })

  it('refuses crops too thin to be pixels and boxes that scale past the render limit', () => {
    expect(valid(makeProject([videoLayer('g', { crop: { x: 0, y: 0, width: 1e-9, height: 1 } })]))).toBe(false)
    expect(valid(makeProject([videoLayer('g', { box: { width: 8000, height: 608 }, transform: still({ scale: 8 }) })]))).toBe(false)
  })

  it('caps the pixel area of each scaled video layer and of all of them together', () => {
    const huge = (id: string) => videoLayer(id, { box: { width: 8000, height: 8000 }, transform: still({ scale: 1 }) })
    expect(issues(makeProject([huge('g')]))).toContain('A scaled layer cannot exceed 16.8 Mpx')
    const big = (id: string) => videoLayer(id, { box: { width: 4000, height: 4000 } , transform: still({ scale: 1 }) })
    expect(issues(makeProject(['a', 'b', 'c', 'd'].map(big)))).toContain('All video layers together cannot exceed 50.3 Mpx')
    expect(valid(makeProject([videoLayer('g', { box: { width: 1080, height: 1920 }, transform: still({ scale: 1.15 }) })]))).toBe(true)
  })

  it('refuses keyframes closer than one frame', () => {
    const x = [{ t: 120, value: 0, ease: 'linear' as const }, { t: 120.001, value: 1, ease: 'linear' as const }]
    expect(issues(makeProject([videoLayer('g', { transform: still({ x }) })]))).toContain('Keyframes must be at least one frame apart')
  })

  it('refuses absurd durations and frame rates', () => {
    expect(valid(makeProject(undefined, { source: { width: 1920, height: 1080, fps: 0.001, start: 100, end: 160 } }))).toBe(false)
    expect(valid(makeProject(undefined, { source: { width: 1920, height: 1080, fps: 30, start: 0, end: 1e9 }, range: { start: 0, end: 1e9 } }))).toBe(false)
  })

  it('refuses blades outside the range and cuts unsorted or overlapping', () => {
    expect(valid(makeProject(undefined, { blades: [105] }))).toBe(false)
    expect(issues(makeProject(undefined, { cuts: [{ start: 120, end: 125 }, { start: 115, end: 122 }] }))).toContain(
      'Cuts must be sorted and must not overlap',
    )
  })

  it('refuses non-object input', () => {
    expect(() => parseProject(null)).toThrow()
    expect(() => parseProject('x')).toThrow()
  })
})
