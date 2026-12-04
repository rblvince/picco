import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'

type Tone = 'sign' | 'neutral' | 'quiet' | 'go' | 'stop'

const TONES: Record<Tone, string> = {
  /** The next action: a yellow wayfinding panel, black type. One per view. */
  sign: 'bg-sign text-sign-ink hover:bg-sign-hover font-semibold',
  neutral: 'bg-hall-3 text-ink hover:bg-line',
  quiet: 'text-ink-2 hover:bg-hall-3 hover:text-ink',
  go: 'bg-go-dim text-go hover:bg-go/25 aria-pressed:bg-go aria-pressed:text-sign-ink',
  stop: 'bg-stop-dim text-stop hover:bg-stop/25 aria-pressed:bg-stop aria-pressed:text-sign-ink',
}

const SIZES = {
  sm: 'h-8 px-2.5 text-sm gap-1.5',
  md: 'h-10 px-3.5 text-[0.9375rem] gap-2',
  lg: 'h-12 px-4 text-base gap-2.5',
} as const

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly ref?: Ref<HTMLButtonElement>
  readonly tone?: Tone
  readonly size?: keyof typeof SIZES
}

/** Button look for elements that are not buttons, such as a download link. */
export const buttonClass = (tone: Tone = 'neutral', size: keyof typeof SIZES = 'md'): string =>
  `inline-flex items-center justify-center rounded-[4px] font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${SIZES[size]} ${TONES[tone]}`

export function Button({ tone = 'neutral', size = 'md', className = '', type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`${buttonClass(tone, size)} ${className}`}
      {...props}
    />
  )
}

export function ErrorNote({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="rounded-[4px] bg-stop-dim px-3 py-2 text-sm text-stop">
      {children}
    </p>
  )
}

/** A section of the hall: plain heading in sentence case, content below. */
export function Panel({ title, action, children }: { readonly title: string; readonly action?: ReactNode; readonly children: ReactNode }) {
  return (
    <section className="rounded-[6px] bg-hall-2 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Inline keyboard key hint. */
export function Kbd({ children }: { readonly children: ReactNode }) {
  return (
    <kbd className="inline-grid min-w-5 place-items-center rounded-[3px] border border-line-strong px-1 font-mono text-[0.6875rem] leading-4 text-ink-2">
      {children}
    </kbd>
  )
}
