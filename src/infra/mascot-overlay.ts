import { join } from 'node:path'
import type { Appearance } from '../core/mascot.ts'
import { loadManifest, MASCOT_DIR, rowIndex, type SheetSpec } from '../core/mascot-manifest.ts'

/**
 * The mascot layer as ffmpeg (spec 2026-12-09 "mascotte"): each sheet is one looping image input, split once per
 * appearance; every appearance is trimmed to its window, crops its row's frame from the clock, scales it up
 * without smoothing and is overlaid there, after the subtitles; the picture runs on once a sprite ends.
 */

type Sheet = Appearance['sheet']
const SHEET_ORDER: readonly Sheet[] = ['bulbo', 'fx', 'logo']

/** Seconds as ffmpeg reads them: at most three decimals, no trailing zeros. */
const num = (value: number): string => String(Number(value.toFixed(3)))

const sheetsUsed = (appearances: readonly Appearance[]): Sheet[] => SHEET_ORDER.filter((s) => appearances.some((a) => a.sheet === s))

/** The image inputs, in the order mascotChain numbers them from its first input. */
export function mascotInputs(appearances: readonly Appearance[], fps: number): string[] {
  const manifest = loadManifest()
  return sheetsUsed(appearances).flatMap((sheet) => ['-loop', '1', '-framerate', String(fps), '-i', join(MASCOT_DIR, manifest[sheet].file)])
}

/**
 * How early each overlay switches on. `t` is a float (frame 1071 at 60 fps is 17.8499…) while the trimmed branch
 * holds that frame exactly: enabled from 17.85 it would show nothing for one frame. Earlier is harmless, since the
 * branch has no frame before its window.
 */
const ENABLE_LEAD = 0.001

/** The frame of an animated row at the overlay's clock: looping, or held on its last frame. */
function cropOf(spec: SheetSpec, appearance: Appearance): string {
  const { w, h } = spec.cell
  const row = appearance.row as string
  const frames = spec.rows[row] as number
  const tick = `floor((t-${num(appearance.clock ?? appearance.start)})*${spec.fps})`
  const frame = appearance.loop ? `mod(${tick},${frames})` : `min(${tick},${frames - 1})`
  return `crop=${w}:${h}:'${w}*${frame}':${rowIndex(spec, row) * h}`
}

function spriteFilter(appearance: Appearance): string {
  const manifest = loadManifest()
  // Only the window is worked: a branch cropped and scaled for the whole clip costs a render's worth of frames.
  const window = `trim=start=${num(appearance.start)}:end=${num(appearance.end)}`
  const scale = `scale=iw*${appearance.scale}:ih*${appearance.scale}:flags=neighbor`
  return appearance.sheet === 'logo' ? `${window},${scale}` : `${window},${cropOf(manifest[appearance.sheet], appearance)},${scale}`
}

/** The filtergraph from the picture labelled `from` to `to`, with every appearance on top. */
export function mascotChain(appearances: readonly Appearance[], firstInput: number, from: string, to: string): string {
  if (appearances.length === 0) return `${from}null${to}`
  const sheets = sheetsUsed(appearances)
  const uses = sheets.map((sheet) => appearances.filter((a) => a.sheet === sheet))
  const splits = sheets.map((sheet, k) => {
    const labels = (uses[k] as Appearance[]).map((_, i) => `[mz${sheet}${i}]`)
    const input = `[${firstInput + k}:v]`
    return labels.length === 1 ? `${input}null${labels[0]}` : `${input}split=${labels.length}${labels.join('')}`
  })
  const ordered = sheets.flatMap((sheet, k) => (uses[k] as Appearance[]).map((a, i) => ({ a, source: `[mz${sheet}${i}]` })))
  const sprites = ordered.map(({ a, source }, i) => `${source}${spriteFilter(a)}[mzs${i}]`)
  const overlays = ordered.map(({ a }, i) => {
    const under = i === 0 ? from : `[mzo${i - 1}]`
    const out = i === ordered.length - 1 ? to : `[mzo${i}]`
    return `${under}[mzs${i}]overlay=${a.x}:${a.y}:enable='between(t,${num(a.start - ENABLE_LEAD)},${num(a.end)})':eof_action=pass${out}`
  })
  return [...splits, ...sprites, ...overlays].join(';')
}
