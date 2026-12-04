import { describe, expect, it } from 'vitest'
import { compileVideo } from '../../src/core/edl/compile.ts'
import { layerLines } from '../../src/core/edl/compileAss.ts'
import { evaluate, keptSpansOf, outputAt, outputDuration, stillAt, vodTimeAt } from '../../src/core/edl/evaluate.ts'
import { upgradeProject } from '../../src/core/edl/migrate.ts'
import { blade, restoreGap, rippleDelete, setRange } from '../../src/core/edl/ops.ts'
import { parseProject } from '../../src/core/edl/schema.ts'
import { extentOf, gapsOf, isChronological, segmentsFromCuts } from '../../src/core/edl/segments.ts'
import type { Segment } from '../../src/core/edl/types.ts'
import { projectArgs } from '../../src/infra/vertical.ts'
import { cutsOf, deepFreeze, makeProject, textLayer, videoLayer } from './fixtures.ts'

const seg = (id: string, start: number, end: number): Segment => ({ id, source: { start, end } })

/** 130–134 first (cold open), then 110–120, then 130–134 again. */
const COLD_OPEN = [seg('s3', 130, 134), seg('s1', 110, 120), seg('s2', 130, 134)]

describe('segmentsFromCuts', () => {
  it('turns a range with cuts into its kept segments, in order, with stable ids', () => {
    expect(segmentsFromCuts({ start: 110, end: 140 }, [{ start: 120, end: 124 }])).toEqual([seg('s1', 110, 120), seg('s2', 124, 140)])
  })

  it('drops kept slivers too short to show, like the old cuts did', () => {
    expect(segmentsFromCuts({ start: 110, end: 140 }, [{ start: 110.05, end: 120 }])).toEqual([seg('s1', 120, 140)])
  })
})

describe('extentOf, gapsOf, isChronological', () => {
  it('spans from the earliest to the latest source moment of any segment', () => {
    expect(extentOf(makeProject(undefined, { segments: COLD_OPEN }))).toEqual({ start: 110, end: 134 })
  })

  it('lists the parts of the extent no segment shows', () => {
    expect(gapsOf(makeProject(undefined, { segments: [seg('a', 110, 120), seg('b', 124, 130), seg('c', 132, 140)] }))).toEqual([
      { start: 120, end: 124 },
      { start: 130, end: 132 },
    ])
    expect(gapsOf(makeProject(undefined, { segments: COLD_OPEN }))).toEqual([{ start: 120, end: 130 }])
  })

  it('tells a plain cut list from a reordered or repeated one', () => {
    expect(isChronological(makeProject(undefined, { segments: [seg('a', 110, 120), seg('b', 124, 140)] }))).toBe(true)
    expect(isChronological(makeProject(undefined, { segments: COLD_OPEN }))).toBe(false)
  })
})

describe('upgradeProject (v1 → v2)', () => {
  const { segments: _unused, ...rest } = makeProject()
  const v1 = { ...rest, version: 1, range: { start: 110, end: 140 }, cuts: [{ start: 120, end: 124 }] }

  it('replaces range and cuts with the kept segments and bumps the version', () => {
    const upgraded = upgradeProject(deepFreeze(structuredClone(v1))) as Record<string, unknown>
    expect(upgraded.version).toBe(2)
    expect(upgraded.segments).toEqual([seg('s1', 110, 120), seg('s2', 124, 140)])
    expect(upgraded).not.toHaveProperty('range')
    expect(upgraded).not.toHaveProperty('cuts')
  })

  it('renders the same clip: same kept time and the same output clock', () => {
    const after = parseProject(v1)
    expect(keptSpansOf(after)).toEqual([
      { start: 110, end: 120 },
      { start: 124, end: 140 },
    ])
    expect(outputDuration(after)).toBe(26)
    expect(outputAt(keptSpansOf(after), 125)).toBe(11)
  })

  it('drops blades left outside the clip once an edge cut is gone, so a saved v1 project still opens', () => {
    const edge = { ...v1, cuts: [{ start: 110, end: 115 }], blades: [112, 130] }
    expect(parseProject(edge).blades).toEqual([130])
  })

  it('leaves anything that is not a v1 project to the schema', () => {
    const v2 = makeProject()
    expect(upgradeProject(v2)).toBe(v2)
    expect(upgradeProject('nope')).toBe('nope')
  })
})

describe('time over reordered and repeated segments', () => {
  const project = makeProject([videoLayer('game'), textLayer('title', { visible: { start: 112, end: 118 } })], { segments: COLD_OPEN })

  it('lasts the sum of its segments, repeats included', () => {
    expect(outputDuration(project)).toBe(18)
  })

  it('shows each output second from its own segment', () => {
    expect(vodTimeAt(project, 0)).toBe(130)
    expect(vodTimeAt(project, 4)).toBe(110)
    expect(vodTimeAt(project, 14.5)).toBe(130.5)
    expect(vodTimeAt(project, 18)).toBeNull()
  })

  it('places a VOD moment at its first showing; a gap lands where the next later segment starts', () => {
    const spans = keptSpansOf(project)
    expect(outputAt(spans, 131)).toBe(1)
    expect(outputAt(spans, 115)).toBe(9)
    expect(outputAt(spans, 125)).toBe(0)
    expect(outputAt(spans, 100)).toBe(4)
    expect(outputAt(spans, 150)).toBe(18)
  })

  it('keeps the plain clamp of a chronological clip', () => {
    const spans = [
      { start: 110, end: 120 },
      { start: 124, end: 140 },
    ]
    expect([100, 115, 122, 124, 130, 140, 150].map((t) => outputAt(spans, t))).toEqual([0, 5, 10, 10, 16, 26, 26])
  })

  it('freezes the right moment of a repeated segment for a still', () => {
    const frozen = stillAt(project, 15)
    expect(frozen?.vod).toBe(131)
    expect(frozen?.project.segments).toHaveLength(1)
    expect(frozen ? outputDuration(frozen.project) : 0).toBe(1)
  })

  it('counts a layer as visible anywhere inside the extent', () => {
    expect(evaluate(project, 125)[0]?.visible).toBe(true)
    expect(evaluate(project, 135)[0]?.visible).toBe(false)
  })
})

describe('schema — segments', () => {
  it('accepts a cold open with a repeated segment', () => {
    const project = makeProject(undefined, { segments: COLD_OPEN })
    expect(parseProject(project)).toEqual(project)
  })

  it.each([
    ['no segment', [], /at least 1/i],
    ['a segment outside the source', [seg('a', 90, 120)], /inside the source/i],
    ['a segment too short to show', [seg('a', 110, 140), seg('b', 141, 141.05)], /at least/i],
    ['duplicate ids', [seg('a', 110, 120), seg('a', 124, 140)], /unique/i],
    ['a clip too short overall', [seg('a', 110, 110.5)], /at least/i],
  ])('refuses %s', (_, segments, message) => {
    expect(() => parseProject(makeProject(undefined, { segments }))).toThrow(message)
  })
})

describe('ops over segments', () => {
  const plain = makeProject(undefined, { segments: [seg('s1', 110, 120), seg('s2', 124, 140)] })

  it('ripple delete splits the segment it falls in and keeps the others', () => {
    const next = rippleDelete(deepFreeze(structuredClone(plain)), { start: 130, end: 132 })
    expect(next.segments.map((s) => s.source)).toEqual([
      { start: 110, end: 120 },
      { start: 124, end: 130 },
      { start: 132, end: 140 },
    ])
    expect(new Set(next.segments.map((s) => s.id)).size).toBe(3)
  })

  it('ripple delete cuts every showing of a repeated moment', () => {
    const next = rippleDelete(makeProject(undefined, { segments: COLD_OPEN }), { start: 132, end: 134 })
    expect(next.segments.map((s) => s.source)).toEqual([
      { start: 130, end: 132 },
      { start: 110, end: 120 },
      { start: 130, end: 132 },
    ])
  })

  it('setRange trims the edges of a chronological clip and widens its first and last segments', () => {
    expect(setRange(plain, { start: 115, end: 140 }).segments.map((s) => s.source)).toEqual([
      { start: 115, end: 120 },
      { start: 124, end: 140 },
    ])
    expect(setRange(plain, { start: 105, end: 150 }).segments.map((s) => s.source)).toEqual([
      { start: 105, end: 120 },
      { start: 124, end: 150 },
    ])
    expect(setRange(plain, { start: 122, end: 140 }).segments.map((s) => s.source)).toEqual([{ start: 124, end: 140 }])
  })

  it('setRange leaves a reordered clip alone: its edges are not a range', () => {
    const reordered = makeProject(undefined, { segments: COLD_OPEN })
    expect(setRange(reordered, { start: 112, end: 134 })).toBe(reordered)
  })

  it('restoring a gap joins the two segments around it', () => {
    const next = restoreGap(plain, { start: 120, end: 124 })
    expect(next.segments.map((s) => s.source)).toEqual([{ start: 110, end: 140 }])
    expect(restoreGap(plain, { start: 121, end: 123 })).toBe(plain)
  })

  it('blades only inside the extent', () => {
    expect(blade(plain, 130).blades).toEqual([130])
    expect(blade(plain, 141)).toBe(plain)
  })
})

describe('render over segments', () => {
  const graphOf = (args: readonly string[]): string => args[args.indexOf('-filter_complex') + 1] ?? ''
  const plainFinish = { ...makeProject().finish, punchIn: false, loop: false }

  it('feeds a reordered edit one pre-trimmed input per segment, in playback order', () => {
    const project = makeProject([videoLayer('game')], { segments: COLD_OPEN, finish: plainFinish })
    const args = projectArgs('/in/src.mp4', project, '/out/clip.mp4')
    const inputs = args.flatMap((arg, i) => (arg === '-i' ? [[args[i - 4], args[i - 3], args[i - 2], args[i - 1]]] : []))
    expect(inputs).toEqual([
      ['-ss', '30.000', '-t', '4.000'],
      ['-ss', '10.000', '-t', '10.000'],
      ['-ss', '30.000', '-t', '4.000'],
    ])
    expect(args.slice(args.lastIndexOf('-i') + 2)).not.toContain('-t')
    expect(graphOf(args)).toContain('[1:v]trim=duration=10.000,setpts=PTS-STARTPTS[k1v]')
    expect(graphOf(args)).toContain('[1:a]atrim=duration=10.000,asetpts=PTS-STARTPTS')
    expect(graphOf(args)).toContain('concat=n=3:v=1:a=1[cutv][cuta]')
  })

  it('fades the audio for two frames on each side of every join, never at the clip ends', () => {
    const project = makeProject([videoLayer('game')], { ...cutsOf([{ start: 120, end: 124 }]), finish: plainFinish })
    const graph = graphOf(projectArgs('in.mp4', project, 'out.mp4'))
    expect(graph).toContain('asetpts=PTS-STARTPTS,afade=t=out:st=9.933:d=0.067[k0a]')
    expect(graph).toContain('asetpts=PTS-STARTPTS,afade=t=in:d=0.067[k1a]')
    expect(graph).not.toMatch(/afade=t=in:d=0\.067\[k0a\]/)
  })

  it('never lets the two join fades of a very short segment overlap', () => {
    const project = makeProject([videoLayer('game')], { segments: [seg('a', 110, 120), seg('b', 125, 125.1), seg('c', 130, 140)], finish: plainFinish })
    const graph = graphOf(projectArgs('in.mp4', project, 'out.mp4'))
    expect(graph).toContain('afade=t=in:d=0.050,afade=t=out:st=0.050:d=0.050[k1a]')
  })

  it('shows a text again each time its moment repeats, in the overlay and in the script', () => {
    const shown = { visible: { start: 130, end: 134 } }
    const project = makeProject([videoLayer('game'), videoLayer('pip', shown), textLayer('t', shown)], { segments: COLD_OPEN })
    expect(compileVideo(project)).toContain("enable='gte(t,0.0000)*lt(t,4.0000)+gte(t,14.0000)*lt(t,18.0000)'")
    expect(layerLines(project).map((line) => line.split(',').slice(1, 3).join(','))).toEqual(['0:00:00.00,0:00:04.00', '0:00:14.00,0:00:18.00'])
  })
})
