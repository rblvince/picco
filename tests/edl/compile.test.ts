import { describe, expect, it } from 'vitest'
import { animExpr, compileVideo, renderFps } from '../../src/core/edl/compile.ts'
import { valueAt, vodTimeAt } from '../../src/core/edl/evaluate.ts'
import type { BackdropLayer, Keyframe } from '../../src/core/edl/types.ts'
import { cutsOf, makeProject, rectLayer, still, textLayer, videoLayer } from './fixtures.ts'

const kf = (t: number, value: number, ease: Keyframe['ease'] = 'linear'): Keyframe => ({ t, value, ease })

/** Runs one of our ffmpeg expressions in JS. They only hold numbers, t, + - * / ( ) and these functions. */
function runExpr(expr: string, t: number): number {
  expect(expr).toMatch(/^[\d.t+\-*/(),\sa-z]*$/)
  const js = expr.replaceAll('if(', 'iff(')
  const fn = new Function('t', 'iff', 'lt', 'clip', 'pow', `return ${js}`) as (...args: unknown[]) => number
  return fn(
    t,
    (c: number, a: number, b: number) => (c ? a : b),
    (a: number, b: number) => (a < b ? 1 : 0),
    (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi),
    Math.pow,
  )
}

const backdrop = (id: string): BackdropLayer => ({
  id,
  name: id,
  visible: null,
  locked: false,
  kind: 'backdrop',
  crop: { x: 0, y: 0, width: 1, height: 1 },
  blur: 10,
})

describe('animExpr', () => {
  it('writes a constant as a plain number', () => {
    expect(animExpr(makeProject(), 540)).toBe('540.0000')
    expect(animExpr(makeProject(), -12.5)).toBe('(-12.5000)')
  })

  it('matches valueAt at every output instant, across cuts, eases and keyframes outside the range', () => {
    const project = makeProject(undefined, cutsOf([{ start: 115, end: 120 }]))
    const keyframes = [
      kf(105, -40, 'easeOut'),
      kf(112, 10, 'easeInOut'),
      kf(117, 200, 'easeIn'),
      kf(125, 0, 'hold'),
      kf(130, 50),
      kf(150, -5),
    ]
    const expr = animExpr(project, keyframes)
    expect(expr).not.toMatch(/\+-|--/)
    for (let t = 0; t < 25; t += 0.05) {
      const vod = vodTimeAt(project, t) as number
      expect(runExpr(expr, t)).toBeCloseTo(valueAt(keyframes, vod), 3)
    }
  })

  it('collapses to a constant when the keyframes all lie outside the clip', () => {
    expect(animExpr(makeProject(), [kf(145, 2), kf(150, 3)])).toBe('2.0000')
  })
})

describe('renderFps', () => {
  it('keeps 60 fps for a source shot at 50 fps or more, and renders anything slower at 30', () => {
    expect(renderFps(60)).toBe(60)
    expect(renderFps(50)).toBe(60)
    expect(renderFps(30)).toBe(30)
    expect(renderFps(29.97)).toBe(30)
  })

  it('composes a 60 fps source on a 60 fps base, so no frame is thrown away', () => {
    const project = makeProject([videoLayer('game')])
    expect(compileVideo({ ...project, source: { ...project.source, fps: 60 } })).toContain(':r=60[base]')
    expect(compileVideo(project)).toContain(':r=30[base]')
  })
})

describe('compileVideo', () => {
  const graphOf = (...layers: Parameters<typeof makeProject>[0][]) => compileVideo(makeProject(layers[0]))

  it('lays the video layers over a dark 1080x1920 base, bottom to top, and ends on [v]', () => {
    const graph = compileVideo(makeProject([backdrop('bg'), videoLayer('game'), videoLayer('cam')]))
    expect(graph).toMatch(/^\[0:v\]split=3\[s0\]\[s1\]\[s2\];/)
    // an endless base cut to length at the top: a base with d= stalls the loop's tpad after cuts
    expect(graph).toContain('color=c=0x121318:s=1080x1920:r=30[base]')
    expect(graph).toMatch(/\[o2\]trim=duration=30\.0000,format=yuv420p\[v\]$/)
    expect(graph.indexOf('[base][l0]overlay')).toBeLessThan(graph.indexOf('[o0][l1]overlay'))
    expect(graph.indexOf('[o0][l1]overlay')).toBeLessThan(graph.indexOf('[o1][l2]overlay'))
    expect(graph).toMatch(/format=yuv420p\[v\]$/)
  })

  it('composites in yuv444, so a layer at an odd pixel offset is not snapped to the chroma grid', () => {
    const graph = compileVideo(makeProject([backdrop('bg'), videoLayer('game')]))
    expect(graph.match(/overlay=[^[]*/g)?.every((overlay) => overlay.endsWith(':format=yuv444'))).toBe(true)
  })

  it('leaves texts and shapes to the ASS script', () => {
    const graph = graphOf([videoLayer('game'), textLayer('title'), rectLayer('bar')])
    expect(graph).toMatch(/^\[0:v\]null\[s0\];/)
    expect(graph).not.toContain('[l1]')
  })

  it('reads from another input label, such as the cut stream', () => {
    expect(compileVideo(makeProject(), '[cutv]')).toMatch(/^\[cutv\]null\[s0\];/)
    expect(() => compileVideo(makeProject(), "[0:v]';drawtext")).toThrow(/input label/)
  })

  it('blurs a backdrop small and scales it back to the frame', () => {
    expect(graphOf([backdrop('bg')])).toContain('scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=10:2,scale=1080:1920')
  })

  it('leaves an unblurred backdrop to the solid ink base', () => {
    const graph = graphOf([{ ...backdrop('bg'), blur: 0 }, videoLayer('game')])
    expect(graph).toMatch(/^\[0:v\]null\[s0\];/)
    expect(graph).not.toContain('scale=1080:1920')
  })

  it('crops the region, fits the box and draws the border', () => {
    const cover = graphOf([videoLayer('g', { crop: { x: 0.5, y: 0, width: 0.25, height: 0.5 } })])
    expect(cover).toContain('crop=w=iw*0.2500:h=ih*0.5000:x=iw*0.5000:y=ih*0.0000')
    expect(cover).toContain('scale=1080:608:force_original_aspect_ratio=increase,crop=1080:608')
    const contain = graphOf([videoLayer('g', { fit: 'contain', border: { px: 6, color: 'yellow' } })])
    expect(contain).toContain('scale=1080:608:force_original_aspect_ratio=decrease:force_divisible_by=2')
    expect(contain).toContain('pad=iw+12:ih+12:6:6:color=0xFFE01A')
  })

  it('folds a constant scale into the box and animates a keyframed one per frame', () => {
    expect(graphOf([videoLayer('g', { transform: still({ scale: 0.5 }) })])).toContain('scale=540:304:')
    const animated = graphOf([videoLayer('g', { transform: still({ scale: [kf(110, 1), kf(120, 2)] }) })])
    expect(animated).toMatch(/scale=w='max\(2,trunc\(iw\*\(.+\)\/2\)\*2\)':h='.+':eval=frame/)
    // rotate and overlay size themselves once: the varying frame is centred on a canvas for the peak scale
    expect(animated).toContain("pad=2160:1216:x='(ow-iw)/2':y='(oh-ih)/2':color=black@0:eval=frame")
  })

  it('centres the layer on x/y and rotates it around its centre', () => {
    const graph = graphOf([videoLayer('g', { transform: still({ x: 300, rotation: 15 }) })])
    expect(graph).toContain("rotate=a='15.0000*PI/180':ow='hypot(iw,ih)':oh=ow:c=black@0")
    expect(graph).toContain("overlay=x='300.0000-w/2':y='960.0000-h/2'")
    expect(graphOf()).not.toContain('rotate=')
  })

  it('shows a layer only inside its visible span, in output time', () => {
    const project = makeProject([videoLayer('pip', { visible: { start: 118, end: 125 } })], cutsOf([{ start: 115, end: 120 }]))
    expect(compileVideo(project)).toContain("enable='gte(t,5.0000)*lt(t,10.0000)'")
  })

  it('applies opacity as a constant alpha or as fades', () => {
    expect(graphOf([videoLayer('g', { transform: still({ opacity: 0.5 }) })])).toContain('colorchannelmixer=aa=0.5000')
    const ramps = graphOf([
      videoLayer('g', { transform: still({ opacity: [kf(110, 0), kf(111, 1), kf(130, 1, 'hold'), kf(135, 0)] }) }),
    ])
    expect(ramps).toContain('fade=t=in:st=0.0000:d=1.0000:alpha=1')
    expect(ramps).toContain('fade=t=out:st=24.9667:d=0.0333:alpha=1')
    expect(graphOf()).not.toMatch(/fade=|colorchannelmixer/)
  })
})
