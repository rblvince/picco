import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Tone = 'primary' | 'neutral' | 'good' | 'bad'

const TONES: Record<Tone, string> = {
  primary: 'bg-peak text-zinc-950 hover:brightness-110',
  neutral: 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700',
  good: 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 aria-pressed:bg-emerald-500 aria-pressed:text-emerald-950',
  bad: 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 aria-pressed:bg-rose-500 aria-pressed:text-rose-950',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly tone?: Tone
}

export function Button({ tone = 'neutral', className = '', type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${TONES[tone]} ${className}`}
      {...props}
    />
  )
}

export function ErrorNote({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
      {children}
    </p>
  )
}

export function Panel({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5">
      <h2 className="mb-4 text-sm font-semibold tracking-wide text-zinc-400 uppercase">{title}</h2>
      {children}
    </section>
  )
}
