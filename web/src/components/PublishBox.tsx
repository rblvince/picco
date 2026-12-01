import { useEffect, useId, useRef, useState } from 'react'
import { buildCaption, MAX_CAPTION_LENGTH } from '../../../src/core/caption.ts'
import { api, errorMessage, type PublishJob, type RunClip } from '../lib/api.ts'
import { PUBLISH_LABELS, isPublishActive } from '../lib/publish.ts'
import { Button, ErrorNote } from './ui.tsx'

const POLL_MS = 2000
const FLASH_MS = 2000

interface PublishBoxProps {
  readonly runId: string
  readonly streamer: string | null
  readonly clip: RunClip
  readonly onChange: (clip: RunClip) => void
  /** Owned by the card, so a send in progress survives this box being unmounted (editing, new render). */
  readonly job: PublishJob | null
  readonly onJobChange: (job: PublishJob) => void
}

type Pending = 'save' | 'send' | 'suggest' | null

/** Edits the caption (by hand or with Claude) and sends an approved, subtitled clip to the TikTok inbox as a draft. */
export function PublishBox({ runId, streamer, clip, onChange, job, onJobChange }: PublishBoxProps) {
  const defaultCaption = buildCaption({ streamer })
  const savedCaption = clip.caption ?? defaultCaption
  const [draft, setDraft] = useState(savedCaption)
  const [options, setOptions] = useState<readonly string[]>([])
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const mounted = useRef(true)
  const flashTimer = useRef<number | undefined>(undefined)
  const captionId = useId()
  const counterId = useId()

  const active = job !== null && isPublishActive(job.state)
  const dirty = draft.trim() !== savedCaption.trim()
  const isDefault = draft.trim() === defaultCaption.trim()
  const canSend = clip.subtitles && pending === null && !active && draft.trim() !== ''

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(flashTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!job || !isPublishActive(job.state)) return
    let live = true
    const timer = window.setTimeout(() => {
      api.getPublish(job.id).then(
        (next) => {
          if (!live) return
          onJobChange(next)
          setError(null)
          setTick((n) => n + 1)
        },
        (reason: unknown) => {
          if (!live) return
          setError(`Impossibile aggiornare lo stato: ${errorMessage(reason)}`)
          setTick((n) => n + 1)
        },
      )
    }, POLL_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [job, tick, onJobChange])

  const showFlash = (message: string) => {
    setFlash(message)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), FLASH_MS)
  }

  /** One request at a time; responses arriving after unmount are dropped. */
  const run = async (kind: Exclude<Pending, null>, task: () => Promise<void>) => {
    if (pending !== null) return
    setPending(kind)
    setError(null)
    try {
      await task()
    } catch (reason: unknown) {
      if (mounted.current) setError(errorMessage(reason))
    } finally {
      if (mounted.current) setPending(null)
    }
  }

  /** Persists the draft; the default caption is stored as null so it keeps following the streamer name. */
  const saveCaption = async (): Promise<void> => {
    const caption = isDefault ? null : draft.trim()
    const saved = await api.setCaption(runId, clip.rank, caption)
    if (!mounted.current) return
    setDraft(saved.caption ?? defaultCaption)
    onChange(saved)
  }

  const save = () =>
    run('save', async () => {
      await saveCaption()
      if (mounted.current) showFlash('Didascalia salvata ✓')
    })

  const send = () =>
    run('send', async () => {
      if (dirty) await saveCaption()
      const started = await api.publish(runId, clip.rank)
      onJobChange(started)
    })

  const suggest = () =>
    run('suggest', async () => {
      const proposals = await api.suggestCaptions(runId, clip.rank)
      if (mounted.current) setOptions([...new Set(proposals.map((option) => option.slice(0, MAX_CAPTION_LENGTH)))])
    })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      showFlash('Didascalia copiata ✓')
    } catch (reason: unknown) {
      setError(`Copia non riuscita: ${errorMessage(reason)}`)
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-sm">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={captionId} className="text-xs text-zinc-400">
            Didascalia TikTok
          </label>
          <div className="flex gap-1.5">
            <Button className="text-xs" disabled={pending !== null} onClick={suggest}>
              {pending === 'suggest' ? 'Claude sta scrivendo…' : 'Proponi con Claude'}
            </Button>
            <Button className="text-xs" onClick={copy}>
              Copia didascalia
            </Button>
          </div>
        </div>
        <textarea
          id={captionId}
          value={draft}
          maxLength={MAX_CAPTION_LENGTH}
          aria-describedby={counterId}
          onChange={(event) => setDraft(event.target.value)}
          rows={6}
          className="w-full resize-y rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
        />
        <div className="flex items-center justify-between text-xs text-zinc-500">
          <span id={counterId}>
            {draft.length}/{MAX_CAPTION_LENGTH} caratteri
          </span>
          <div className="flex gap-1.5">
            <Button className="text-xs" disabled={pending !== null || isDefault} onClick={() => setDraft(defaultCaption)}>
              Ripristina predefinita
            </Button>
            <Button className="text-xs" disabled={pending !== null || !dirty} onClick={save}>
              Salva didascalia
            </Button>
          </div>
        </div>
        <p aria-live="polite" className="min-h-4 text-xs text-emerald-300">
          {pending === 'suggest' ? 'Claude sta scrivendo le proposte…' : flash}
        </p>
      </div>

      {options.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-xs text-zinc-400">Proposte di Claude: scegline una, poi ritoccala se vuoi</legend>
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setDraft(option)}
              aria-pressed={draft === option}
              className="block w-full whitespace-pre-line rounded-md border border-zinc-800 bg-zinc-900/60 p-2 text-left text-xs text-zinc-300 transition hover:border-zinc-600 aria-pressed:border-peak">
              {option}
            </button>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button tone="primary" disabled={!canSend} onClick={send}>
          {job?.state === 'inbox' ? 'Invia di nuovo' : 'Invia come bozza a TikTok'}
        </Button>
        <span aria-live="polite" className={job?.state === 'failed' ? 'text-rose-300' : 'text-zinc-400'}>
          {job ? PUBLISH_LABELS[job.state] : ''}
        </span>
      </div>
      {!clip.subtitles && (
        <p className="text-xs text-amber-200">
          Per TikTok servono i sottotitoli: apri «Modifica», lascia attivi i sottotitoli e salva il render.
        </p>
      )}
      {job?.error && <ErrorNote>{job.error}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}
