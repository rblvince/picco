import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MASCOT_DIR, loadManifest, rowIndex } from '../src/core/mascot-manifest.ts'

const pngSize = (file: string): { w: number; h: number } => {
  const bytes = readFileSync(join(MASCOT_DIR, file))
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) }
}

describe('mascot manifest', () => {
  const manifest = loadManifest()

  it('lists the Bulbo moods and the decorations in sheet order, all at 12 fps', () => {
    expect(Object.keys(manifest.bulbo.rows)).toEqual(['idle', 'hype', 'peak', 'laugh'])
    expect(Object.keys(manifest.fx.rows)).toEqual(['heart', 'arrow', 'bolt', 'spark', 'plus'])
    expect(manifest.bulbo.fps).toBe(12)
    expect(manifest.fx.fps).toBe(12)
  })

  it('matches each sheet PNG: wide enough for the longest row, one cell high per row', () => {
    for (const sheet of [manifest.bulbo, manifest.fx]) {
      const size = pngSize(sheet.file)
      const rows = Object.values(sheet.rows)
      expect(size.w).toBeGreaterThanOrEqual(sheet.cell.w * Math.max(...rows))
      expect(size.h).toBe(sheet.cell.h * rows.length)
    }
  })

  it('matches the logo PNG and ships a 1080×1080 profile picture', () => {
    expect(pngSize(manifest.logo.file)).toEqual({ w: manifest.logo.w, h: manifest.logo.h })
    expect(pngSize('logo-profile.png')).toEqual({ w: 1080, h: 1080 })
  })

  it('finds a row by name and refuses an unknown one', () => {
    expect(rowIndex(manifest.bulbo, 'peak')).toBe(2)
    expect(rowIndex(manifest.fx, 'plus')).toBe(4)
    expect(() => rowIndex(manifest.bulbo, 'nope')).toThrow(/nope/)
  })
})
