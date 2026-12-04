import { describe, expect, it } from 'vitest'
import { outputDuration, stillAt } from '../../src/core/edl/evaluate.ts'
import type { Keyframe } from '../../src/core/edl/types.ts'
import { cutsOf, makeProject, still, textLayer, videoLayer } from './fixtures.ts'

const kf = (t: number, value: number): Keyframe => ({ t, value, ease: 'linear' })

describe('stillAt', () => {
  const project = makeProject(
    [
      videoLayer('game', { transform: still({ x: [kf(110, 0), kf(120, 100)] }) }),
      videoLayer('cam', { visible: { start: 130, end: 135 } }),
      textLayer('title'),
    ],
    cutsOf([{ start: 112, end: 118 }]),
  )

  it('freezes every animated value at the VOD moment shown at that output second', () => {
    const frame = stillAt(project, 4)
    // output 4 s → VOD 120 (110–112 kept, 112–118 cut)
    expect(frame?.vod).toBe(120)
    const game = frame?.project.layers.find((layer) => layer.id === 'game')
    expect(game && 'transform' in game ? game.transform.x : null).toBe(100)
  })

  it('drops the layers hidden at that moment and keeps a short uncut range that still survives as a kept span', () => {
    const frame = stillAt(project, 4)
    expect(frame?.project.layers.map((layer) => layer.id)).toEqual(['game', 'title'])
    expect(frame?.project.segments).toHaveLength(1)
    expect(frame?.project.segments[0]?.source.start).toBe(120)
    // a one-frame range would fall under MIN_KEPT_SECONDS and leave a project without any span
    expect(outputDuration(frame!.project)).toBeGreaterThan(0)
    expect(frame?.project.layers.every((layer) => layer.visible === null)).toBe(true)
  })

  it('is null past the end of the clip', () => {
    expect(stillAt(project, 99)).toBeNull()
  })
})
