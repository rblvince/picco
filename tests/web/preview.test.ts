import { describe, expect, it } from 'vitest'
import { previewAt } from '../../web/src/lib/preview.ts'

describe('previewAt', () => {
  it('points at the chat peak, relative to the source cut', () => {
    expect(previewAt({ peakAt: 130, sourceStart: 100, sourceEnd: 160 })).toBe(30)
  })

  it('stays inside the source when the peak falls outside it', () => {
    expect(previewAt({ peakAt: 90, sourceStart: 100, sourceEnd: 160 })).toBe(0)
    expect(previewAt({ peakAt: 200, sourceStart: 100, sourceEnd: 160 })).toBe(60)
  })
})
