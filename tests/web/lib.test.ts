import { describe, expect, it } from 'vitest'
import { activityPath, clipBand } from '../../web/src/lib/chart.ts'
import { formatClock } from '../../web/src/lib/format.ts'
import { moveRegion, resizeRegion } from '../../web/src/lib/region.ts'
import { parseRoute } from '../../web/src/lib/route.ts'

describe('formatClock', () => {
  it('formats minutes and hours', () => {
    expect(formatClock(65.4)).toBe('1:05')
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatClock(0)).toBe('0:00')
  })
})

describe('parseRoute', () => {
  it('maps hashes to pages', () => {
    expect(parseRoute('')).toEqual({ page: 'home' })
    expect(parseRoute('#/')).toEqual({ page: 'home' })
    expect(parseRoute('#/runs/2001234567-20261118-101500')).toEqual({ page: 'run', id: '2001234567-20261118-101500', clip: null })
    expect(parseRoute('#/libreria')).toEqual({ page: 'library' })
  })

  it('falls back to home for unknown or unsafe hashes', () => {
    expect(parseRoute('#/runs/../x')).toEqual({ page: 'home' })
    expect(parseRoute('#/elsewhere')).toEqual({ page: 'home' })
  })
})

describe('region editing', () => {
  const region = { x: 0.6, y: 0.1, width: 0.3, height: 0.3 }

  it('moves a region but keeps it inside the frame', () => {
    expect(moveRegion(region, 0.05, 0.05)).toEqual({ x: 0.65, y: 0.15, width: 0.3, height: 0.3 })
    expect(moveRegion(region, 0.5, -0.5)).toEqual({ x: 0.7, y: 0, width: 0.3, height: 0.3 })
  })

  it('resizes from the bottom-right corner within bounds and a minimum size', () => {
    expect(resizeRegion(region, 0.5, 0.1)).toEqual({ x: 0.6, y: 0.1, width: 0.4, height: 0.4 })
    expect(resizeRegion(region, -0.5, -0.5)).toEqual({ x: 0.6, y: 0.1, width: 0.05, height: 0.05 })
  })
})

describe('activity chart', () => {
  const buckets = [
    { start: 0, messages: 1, uniqueUsers: 1, hype: 0 },
    { start: 5, messages: 9, uniqueUsers: 6, hype: 4 },
    { start: 10, messages: 2, uniqueUsers: 2, hype: 0 },
  ]

  it('draws an area path scaled to the busiest bucket', () => {
    const path = activityPath(buckets, 5, 15, { width: 300, height: 100 })

    expect(path.startsWith('M0,100')).toBe(true)
    expect(path).toContain('L100,0')
    expect(path.endsWith('Z')).toBe(true)
  })

  it('returns an empty path without data', () => {
    expect(activityPath([], 5, 0, { width: 300, height: 100 })).toBe('')
  })

  it('positions a clip band on the time axis', () => {
    expect(clipBand({ start: 30, end: 60 }, 120, 400)).toEqual({ x: 100, width: 100 })
  })
})
