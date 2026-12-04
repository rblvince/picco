/**
 * EDL texts and shapes → ASS Dialogue lines in output time. libass burns them in after the picture
 * graph, so they always sit above the video layers, in project order. Only the text itself is user
 * input, and it passes through sanitizeAssText; every other token is a number formatted here.
 */
import { dialogue, PICCO_YELLOW_BGR, rect, sanitizeAssText } from '../ass.ts'
import { fadesOf, keptSpansOf, OUTPUT_FRAME, outputAt, outputDuration, outputSpansOf, valueAt } from './evaluate.ts'
import type { Animatable, ClipProject, Keyframe, Seconds, ShapeLayer, Span, TextLayer } from './types.ts'

/** Above the karaoke (0), below the signature (2+). */
const ASS_LAYER = 1
const MS = 1000
/** Shorter than one centisecond, a line would vanish in the ASS time format. */
const MIN_LINE = 0.01
const SHAPE_BGR = { yellow: PICCO_YELLOW_BGR, ink: '181312', paper: 'FFFFFF' } as const
/** hook and label reuse the signature styles; plain is the one style the EDL adds. */
const TEXT_STYLES = { hook: 'Hook', label: 'Tag', plain: 'Plain' } as const

export const EDL_STYLES: readonly string[] = [
  'Style: Plain,Arial Black,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H60000000,-1,0,0,0,100,100,0,0,1,6,2,5,40,40,0,1',
]

interface Window {
  readonly start: Seconds
  readonly end: Seconds
}

const round2 = (value: number): number => Number(value.toFixed(2))
const constant = (value: Animatable): number => valueAt(value, 0)
const moving = (value: Animatable): value is readonly Keyframe[] => typeof value !== 'number' && value.length > 1

/**
 * The layer's visible stretches in output time: one per showing (a repeated segment shows it again),
 * none when the edit leaves nothing of it. Animation inside a repeat follows its first showing.
 */
function windowsOf(project: ClipProject, spans: readonly Span[], visible: Span | null): Window[] {
  const windows = visible ? outputSpansOf(spans, visible) : [{ start: 0, end: outputDuration(project) }]
  return windows.filter((w) => w.end - w.start >= MIN_LINE).map((w) => ({ start: round2(w.start), end: w.end }))
}

/** Milliseconds from the line start, as \move and \fade count them. */
const msInto = (window: Window, outputT: Seconds): number => Math.max(0, Math.round((outputT - window.start) * MS))

/** \pos, or \move between two keyframes (linear: ASS cannot ease a move; a hold jumps on its last frame). */
function placement(spans: readonly Span[], window: Window, x: Animatable, y: Animatable): string {
  const keys = moving(x) ? x : moving(y) ? y : null
  if (!keys) return `\\pos(${round2(constant(x))},${round2(constant(y))})`
  const from = keys[0] as Keyframe
  const to = keys[1] as Keyframe
  const end = outputAt(spans, to.t)
  const t1 = msInto(window, from.ease === 'hold' ? end - OUTPUT_FRAME : outputAt(spans, from.t))
  const t2 = msInto(window, end)
  const [x1, y1, x2, y2] = [valueAt(x, from.t), valueAt(y, from.t), valueAt(x, to.t), valueAt(y, to.t)].map(round2)
  return `\\move(${x1},${y1},${x2},${y2},${t1},${t2})`
}

const alphaHex = (opacity: number): string =>
  Math.round((1 - Math.min(Math.max(opacity, 0), 1)) * 255).toString(16).toUpperCase().padStart(2, '0')

/** A constant opacity as \alpha; a 0↔1 ramp (the schema allows in, out, or in then out) as one \fade. */
function opacityTag(spans: readonly Span[], window: Window, opacity: Animatable): string {
  if (!moving(opacity)) {
    const value = constant(opacity)
    return value >= 1 ? '' : `\\alpha&H${alphaHex(value)}&`
  }
  const [first, second] = fadesOf(spans, opacity)
  if (!first) return (opacity[0] as Keyframe).value === 0 ? '\\alpha&HFF&' : ''
  const [a, b] = [msInto(window, first.start), msInto(window, first.start + first.duration)]
  if (first.kind === 'out') return `\\fade(0,0,255,0,0,${a},${b})`
  if (!second) return `\\fade(255,0,0,${a},${b},${b},${b})`
  return `\\fade(255,0,255,${a},${b},${msInto(window, second.start)},${msInto(window, second.start + second.duration)})`
}

function textLines(project: ClipProject, spans: readonly Span[], layer: TextLayer): string[] {
  return windowsOf(project, spans, layer.visible).map((window) => textLine(spans, layer, window))
}

function textLine(spans: readonly Span[], layer: TextLayer, window: Window): string {
  const { x, y, scale, rotation, opacity } = layer.transform
  const size = Math.round(constant(scale) * 100)
  const turn = round2(constant(rotation))
  const tags = [
    '\\an5',
    placement(spans, window, x, y),
    size === 100 ? '' : `\\fscx${size}\\fscy${size}`,
    turn === 0 ? '' : `\\frz${-turn}`,
    opacityTag(spans, window, opacity),
  ].join('')
  return dialogue(ASS_LAYER, window.start, window.end, TEXT_STYLES[layer.style], `{${tags}}${sanitizeAssText(layer.text, layer.upper)}`)
}

function shapeLines(project: ClipProject, spans: readonly Span[], layer: ShapeLayer): string[] {
  const { x, y, width, height } = layer.box
  const tags = `\\an7\\pos(${round2(x)},${round2(y)})\\bord0\\shad0\\c&H${SHAPE_BGR[layer.color]}&\\p1`
  return windowsOf(project, spans, layer.visible).map((window) =>
    dialogue(ASS_LAYER, window.start, window.end, TEXT_STYLES.plain, `{${tags}}${rect(round2(width), round2(height))}`),
  )
}

/** One Dialogue line per visible text or shape, in project order; video layers live in the filtergraph. */
export function layerLines(project: ClipProject): string[] {
  const spans = keptSpansOf(project)
  return project.layers.flatMap((layer) =>
    layer.kind === 'text' ? textLines(project, spans, layer) : layer.kind === 'rect' ? shapeLines(project, spans, layer) : [],
  )
}
