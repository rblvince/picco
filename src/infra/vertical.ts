/** A rectangle expressed as fractions (0–1) of the source frame. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type Layout =
  | { readonly kind: 'blur' }
  | { readonly kind: 'crop' }
  | { readonly kind: 'facecam'; readonly cam: Region }

const OUT_W = 1080
const OUT_H = 1920
/** Facecam layout split: camera on top, gameplay below. */
const CAM_H = 768
const GAME_H = OUT_H - CAM_H
/** The blurred background is rendered small and scaled up: same look, far cheaper. */
const BLUR_W = 270
const BLUR_H = 480
const FRACTION_PATTERN = /^\d*\.?\d+$/
const EPSILON = 1e-9

function invalidRegion(input: string, reason: string): Error {
  return new Error(`Invalid facecam region "${input}": ${reason}. Expected x,y,w,h as fractions, e.g. 0.7,0.05,0.25,0.3`)
}

export function parseRegion(input: string): Region {
  const parts = input.split(',').map((part) => part.trim())
  if (parts.length !== 4 || !parts.every((part) => FRACTION_PATTERN.test(part))) {
    throw invalidRegion(input, 'need four non-negative numbers')
  }
  const [x, y, width, height] = parts.map(Number) as [number, number, number, number]
  if (width <= 0 || height <= 0) throw invalidRegion(input, 'width and height must be positive')
  if (x + width > 1 + EPSILON || y + height > 1 + EPSILON) {
    throw invalidRegion(input, 'region must fit inside the frame')
  }
  return { x, y, width, height }
}

/** Resolves CLI flags to a layout; `null` means "keep the horizontal clip". */
export function parseLayout(kind: string | undefined, region: string | undefined): Layout | null {
  const resolved = kind ?? (region ? 'facecam' : 'blur')
  switch (resolved) {
    case 'none':
      return null
    case 'blur':
    case 'crop':
      return { kind: resolved }
    case 'facecam':
      if (!region) throw new Error('The facecam layout needs --facecam x,y,w,h')
      return { kind: 'facecam', cam: parseRegion(region) }
    default:
      throw new Error(`Unknown layout "${resolved}". Use blur, crop, facecam or none`)
  }
}

const f4 = (value: number): string => value.toFixed(4)

/** Center crop of the widest strip with the given aspect ratio that fits the frame. */
const centerCrop = (aspectW: number, aspectH: number): string =>
  `crop=w='min(iw,ih*${aspectW}/${aspectH})':h='min(ih,iw*${aspectH}/${aspectW})'`

/** Characters allowed in a subtitle path: anything else could escape the quoted filter argument. */
const SAFE_SUBTITLE_PATH = /^[\w./ -]+$/
const LAYOUT_TAIL = ',format=yuv420p[v]'

export const isSafeSubtitlePath = (path: string): boolean => SAFE_SUBTITLE_PATH.test(path)

function subtitleFilter(path: string): string {
  if (!isSafeSubtitlePath(path)) throw new Error(`Unsafe subtitle path "${path}": use letters, digits, / . _ - only`)
  return `ass=filename='${path}'`
}

/** The layout graph; with `subtitlesPath`, the ASS script is burned in after the layout. */
export function verticalFilter(layout: Layout, subtitlesPath?: string): string {
  const graph = layoutFilter(layout)
  if (subtitlesPath === undefined) return graph
  return `${graph.slice(0, -LAYOUT_TAIL.length)},${subtitleFilter(subtitlesPath)}${LAYOUT_TAIL}`
}

function layoutFilter(layout: Layout): string {
  switch (layout.kind) {
    case 'blur':
      return [
        '[0:v]split=2[bg][fg]',
        `[bg]scale=${BLUR_W}:${BLUR_H}:force_original_aspect_ratio=increase,crop=${BLUR_W}:${BLUR_H},boxblur=10:2,scale=${OUT_W}:${OUT_H},setsar=1[bgb]`,
        `[fg]scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=decrease,setsar=1[fgs]`,
        '[bgb][fgs]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]',
      ].join(';')
    case 'crop':
      return `[0:v]${centerCrop(9, 16)},scale=${OUT_W}:${OUT_H},setsar=1,format=yuv420p[v]`
    case 'facecam': {
      const { x, y, width, height } = layout.cam
      return [
        '[0:v]split=2[c][g]',
        `[c]crop=w=iw*${f4(width)}:h=ih*${f4(height)}:x=iw*${f4(x)}:y=ih*${f4(y)},scale=${OUT_W}:${CAM_H}:force_original_aspect_ratio=increase,crop=${OUT_W}:${CAM_H},setsar=1[cam]`,
        `[g]${centerCrop(OUT_W, GAME_H)},scale=${OUT_W}:${GAME_H},setsar=1[game]`,
        '[cam][game]vstack=inputs=2,format=yuv420p[v]',
      ].join(';')
    }
  }
}

/** A sub-range of the input, in seconds from its start. */
export interface Trim {
  readonly offset: number
  readonly duration: number
}

const trimInput = (inputPath: string, trim: Trim | undefined): string[] =>
  trim
    ? ['-ss', trim.offset.toFixed(3), '-i', inputPath, '-t', trim.duration.toFixed(3)]
    : ['-i', inputPath]

/** TikTok plays around -14 LUFS: quiet streams get louder, shouting gets tamed, peaks stay below -1.5 dBTP. */
const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11'

/** ffmpeg args that render a horizontal clip (optionally trimmed) into a 1080x1920 vertical one. */
export function verticalArgs(
  inputPath: string,
  layout: Layout,
  outputPath: string,
  trim?: Trim,
  subtitlesPath?: string,
): string[] {
  return [
    '-hide_banner',
    '-y',
    ...trimInput(inputPath, trim),
    '-filter_complex',
    verticalFilter(layout, subtitlesPath),
    '-map',
    '[v]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-af',
    LOUDNORM,
    '-ar',
    '48000',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    outputPath,
  ]
}
