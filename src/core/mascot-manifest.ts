import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The Bulbo mascot's sprite sheets, as built from assets/mascot/bulbo.px.js: one row per mood or
// decoration, frames left to right in fixed cells.

export type MascotRow = 'idle' | 'hype' | 'peak' | 'laugh'
export type FxRow = 'heart' | 'arrow' | 'bolt' | 'spark' | 'plus'

export interface SheetSpec {
  readonly file: string
  readonly cell: { readonly w: number; readonly h: number }
  readonly fps: number
  /** Row name → frame count, in the sheet's row order. */
  readonly rows: Readonly<Record<string, number>>
}

export interface MascotManifest {
  readonly bulbo: SheetSpec
  readonly fx: SheetSpec
  readonly logo: { readonly file: string; readonly w: number; readonly h: number }
}

export const MASCOT_DIR = fileURLToPath(new URL('../../assets/mascot', import.meta.url))

const MASCOT_ROWS: readonly MascotRow[] = ['idle', 'hype', 'peak', 'laugh']
const FX_ROWS: readonly FxRow[] = ['heart', 'arrow', 'bolt', 'spark', 'plus']
const PNG_SIGNATURE = '89504e470d0a1a0a'

function pngSize(file: string): { w: number; h: number } {
  const bytes = readFileSync(join(MASCOT_DIR, file))
  if (bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) throw new Error(`mascot: ${file} is not a PNG`)
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) }
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0

function checkSheet(name: string, value: unknown, expected: readonly string[]): SheetSpec {
  const sheet = value as SheetSpec | undefined
  const rows = Object.keys(sheet?.rows ?? {})
  if (!sheet || typeof sheet.file !== 'string' || !isCount(sheet.cell?.w) || !isCount(sheet.cell?.h) || !isCount(sheet.fps)) {
    throw new Error(`mascot: manifest sheet "${name}" is malformed`)
  }
  if (rows.join() !== expected.join() || !Object.values(sheet.rows).every(isCount)) {
    throw new Error(`mascot: sheet "${name}" rows are [${rows.join(', ')}], expected [${expected.join(', ')}]`)
  }
  const size = pngSize(sheet.file)
  const longest = Math.max(...Object.values(sheet.rows))
  if (size.w < sheet.cell.w * longest || size.h !== sheet.cell.h * rows.length) {
    throw new Error(`mascot: ${sheet.file} is ${size.w}×${size.h}, too small for its ${rows.length} rows of ${sheet.cell.w}×${sheet.cell.h}`)
  }
  return sheet
}

/** Reads assets/mascot/manifest.json and checks it against the PNGs it names; throws on any mismatch. */
export function loadManifest(): MascotManifest {
  const raw = JSON.parse(readFileSync(join(MASCOT_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>
  const logo = raw.logo as MascotManifest['logo'] | undefined
  if (!logo || typeof logo.file !== 'string') throw new Error('mascot: manifest logo is malformed')
  const size = pngSize(logo.file)
  if (size.w !== logo.w || size.h !== logo.h) throw new Error(`mascot: ${logo.file} is ${size.w}×${size.h}, manifest says ${logo.w}×${logo.h}`)
  return {
    bulbo: checkSheet('bulbo', raw.bulbo, MASCOT_ROWS),
    fx: checkSheet('fx', raw.fx, FX_ROWS),
    logo,
  }
}

/** The 0-based row of `row` in the sheet; throws for a row the sheet does not have. */
export function rowIndex(sheet: SheetSpec, row: string): number {
  const index = Object.keys(sheet.rows).indexOf(row)
  if (index < 0) throw new Error(`mascot: sheet ${sheet.file} has no row "${row}"`)
  return index
}
