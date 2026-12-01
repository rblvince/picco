import { LAYOUT_HINTS, LAYOUT_KINDS, LAYOUT_LABELS, type LayoutKind } from '../lib/labels.ts'

interface LayoutPickerProps {
  readonly value: LayoutKind
  readonly onChange: (kind: LayoutKind) => void
  readonly name: string
  readonly disabled?: boolean
}

/** Rectangles inside an 18×32 (9:16) frame, or 32×18 for horizontal: blur, game, cam and caption zones. */
type Shape = readonly [x: number, y: number, w: number, h: number, part: 'blur' | 'game' | 'cam']
const SHAPES: Record<LayoutKind, readonly Shape[]> = {
  blur: [[0, 0, 18, 32, 'blur'], [0, 11, 18, 10, 'game']],
  blurzoom: [[0, 0, 18, 32, 'blur'], [0, 9, 18, 14, 'game']],
  crop: [[0, 0, 18, 32, 'game']],
  zoom: [[0, 0, 18, 32, 'game'], [3, 6, 12, 20, 'blur']],
  facecam: [[0, 0, 18, 13, 'cam'], [0, 13, 18, 19, 'game']],
  pip: [[0, 0, 18, 32, 'game'], [1.5, 3, 7, 5, 'cam']],
  reaction: [[0, 0, 18, 19, 'cam'], [0, 19, 18, 13, 'game']],
  none: [[0, 0, 32, 18, 'game']],
}
const FILL = { blur: 'fill-ink-3/40', game: 'fill-current opacity-70', cam: 'fill-sign' } as const

function Thumbnail({ kind }: { readonly kind: LayoutKind }) {
  const horizontal = kind === 'none'
  return (
    <svg viewBox={horizontal ? '0 0 32 18' : '0 0 18 32'} aria-hidden="true" className={horizontal ? 'h-5 w-9 shrink-0' : 'h-9 w-5 shrink-0'}>
      {SHAPES[kind].map(([x, y, w, h, part], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={0.8} className={FILL[part]} />
      ))}
      {/* Caption line: karaoke subtitles sit on every 9:16 layout. */}
      {!horizontal && <rect x={4} y={22.5} width={10} height={1.6} rx={0.8} className="fill-white" />}
    </svg>
  )
}

export function LayoutPicker({ value, onChange, name, disabled = false }: LayoutPickerProps) {
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-1.5 disabled:opacity-50">
      <legend className="sr-only">Formato</legend>
      {LAYOUT_KINDS.map((kind) => (
        <label
          key={kind}
          title={LAYOUT_HINTS[kind]}
          className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-[4px] bg-hall-3 px-3 py-1.5 text-sm text-ink-2 transition-colors hover:text-ink has-checked:bg-ink has-checked:font-semibold has-checked:text-sign-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-sign has-disabled:cursor-not-allowed"
        >
          <input type="radio" name={name} value={kind} checked={value === kind} onChange={() => onChange(kind)} className="sr-only" />
          <Thumbnail kind={kind} />
          {LAYOUT_LABELS[kind]}
        </label>
      ))}
    </fieldset>
  )
}
