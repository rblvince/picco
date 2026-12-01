import { LAYOUT_LABELS, type LayoutKind } from '../lib/labels.ts'

const KINDS: readonly LayoutKind[] = ['blur', 'crop', 'facecam', 'none']

interface LayoutPickerProps {
  readonly value: LayoutKind
  readonly onChange: (kind: LayoutKind) => void
  readonly name: string
}

export function LayoutPicker({ value, onChange, name }: LayoutPickerProps) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Formato</legend>
      {KINDS.map((kind) => (
        <label
          key={kind}
          className="cursor-pointer rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 transition has-checked:border-peak has-checked:bg-peak/10 has-checked:text-zinc-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-peak"
        >
          <input
            type="radio"
            name={name}
            value={kind}
            checked={value === kind}
            onChange={() => onChange(kind)}
            className="sr-only"
          />
          {LAYOUT_LABELS[kind]}
        </label>
      ))}
    </fieldset>
  )
}
