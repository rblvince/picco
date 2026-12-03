import { useEffect, useId, useRef, useState } from 'react'
import { buildCaption, MAX_CAPTION_LENGTH } from '../../../src/core/caption.ts'
import { api, errorMessage, mediaUrl, type PublishJob, type RunClip } from '../lib/api.ts'
import { downloadName } from '../lib/publish.ts'
import { Icon } from './icons.tsx'
import { Button, ErrorNote, buttonClass } from './ui.tsx'

const FLASH_MS = 2000

interface PublishBoxProps {
  readonly runId: string
  readonly streamer: string | null
  readonly clip: RunClip
  readonly onChange: (clip: RunClip) => void
  /** Owned and polled by the run page; only the state of an old API draft is still shown. */
  readonly job: PublishJob | null
}

type Pending = 'save' | 'send' | 'suggest' | null

/**
 * Edits the caption (by hand or with the AI). An approved, subtitled clip is already saved in
 * output/da-pubblicare with this caption: Jarvis posts it from the browser at its calendar slot.
 */
export function PublishBox({ runId, streamer, clip, onChange }: PublishBoxProps) {
  const defaultCaption = buildCaption({ streamer })
  const savedCaption = clip.caption ?? defaultCaption
  const [draft, setDraft] = useState(savedCaption)
  const [options, setOptions] = useState<readonly string[]>([])
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const mounted = useRef(true)
  const flashTimer = useRef<number | undefined>(undefined)
  const captionId = useId()
  const counterId = useId()
  const manualId = useId()

  const dirty = draft.trim() !== savedCaption.trim()
  const isDefault = draft.trim() === defaultCaption.trim()
  const ready = clip.subtitles && clip.status === 'approved'
  const canSend = ready && pending === null && draft.trim() !== ''

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(flashTimer.current)
    }
  }, [])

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
      if (mounted.current) showFlash('Didascalia salvata')
    })

  const send = () =>
    run('send', async () => {
      if (dirty) await saveCaption()
      await api.sendNow(runId, clip.rank)
      if (mounted.current) showFlash('Pronta: Jarvis la può postare subito')
    })

  const suggest = () =>
    run('suggest', async () => {
      const proposals = await api.suggestCaptions(runId, clip.rank)
      if (mounted.current) setOptions([...new Set(proposals.map((option) => option.slice(0, MAX_CAPTION_LENGTH)))])
    })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      showFlash('Didascalia copiata')
    } catch (reason: unknown) {
      setError(`Copia non riuscita: ${errorMessage(reason)}`)
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={captionId} className="font-semibold text-ink">
            Didascalia TikTok
          </label>
          <div className="flex gap-1.5">
            <Button size="sm" disabled={pending !== null} onClick={suggest}>
              <Icon name="pen" />
              {pending === 'suggest' ? 'L’AI sta scrivendo…' : 'Proponi con l’AI'}
            </Button>
            <Button size="sm" tone="quiet" onClick={copy}>
              <Icon name="copy" />
              Copia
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
          className="w-full resize-y rounded-[4px] border border-line bg-hall p-3 text-[0.9375rem] leading-relaxed text-ink focus:border-sign focus-visible:outline-offset-0"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
          <span id={counterId}>
            {draft.length}/{MAX_CAPTION_LENGTH} caratteri
          </span>
          <div className="flex gap-1.5">
            <Button size="sm" tone="quiet" disabled={pending !== null || isDefault} onClick={() => setDraft(defaultCaption)}>
              <Icon name="reset" />
              Ripristina predefinita
            </Button>
            <Button size="sm" disabled={pending !== null || !dirty} onClick={save}>
              <Icon name="save" />
              Salva didascalia
            </Button>
          </div>
        </div>
        <p aria-live="polite" className="flex min-h-5 items-center gap-1.5 text-xs text-go">
          {pending === 'suggest' ? (
            <span className="text-ink-2">L’AI sta scrivendo le proposte…</span>
          ) : (
            flash && (
              <>
                <Icon name="check" className="size-3.5" />
                {flash}
              </>
            )
          )}
        </p>
      </div>

      {options.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-xs text-ink-2">Proposte dell’AI: scegline una, poi ritoccala se vuoi</legend>
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setDraft(option)}
              aria-pressed={draft === option}
              className="block w-full whitespace-pre-line rounded-[4px] border border-line bg-hall p-3 text-left text-sm text-ink-2 transition-colors hover:border-line-strong hover:text-ink aria-pressed:border-sign aria-pressed:text-ink">
              {option}
            </button>
          ))}
        </fieldset>
      )}

      {clip.file && (
        <section aria-labelledby={manualId} className="space-y-2 border-t border-line pt-4">
          <h3 id={manualId} className="font-semibold text-ink">
            Pubblica a mano
          </h3>
          <p className="text-xs text-ink-2">
            Se preferisce postarla lei: scarichi il video, lo passi al telefono (per esempio con AirDrop), lo carichi dall’app TikTok e incolli la didascalia.
          </p>
          <div className="flex flex-wrap gap-1.5">
            <a href={mediaUrl(runId, clip.file, clip.version)} download={downloadName(streamer, clip.rank)} className={buttonClass('neutral', 'sm')}>
              <Icon name="download" />
              Scarica il video
            </a>
            <Button size="sm" onClick={copy}>
              <Icon name="copy" />
              Copia la didascalia
            </Button>
          </div>
        </section>
      )}

      {ready && (
        <section className="space-y-2 rounded-[4px] border border-sign/40 bg-sign-dim/40 p-3">
          <p className="flex items-center gap-1.5 font-semibold text-sign">
            <Icon name="check" className="size-4" />
            Salvata in «da-pubblicare» per Jarvis
          </p>
          <p className="text-xs text-ink-2">
            Video e didascalia sono pronti: ogni modifica salvata qui li aggiorna. All’ora del calendario la clip diventa «Da postare» in Libreria e Jarvis la pubblica su TikTok dal browser, dopo la sua conferma.
          </p>
          <Button tone="sign" size="lg" className="w-full justify-between" disabled={!canSend} onClick={send}>
            {pending === 'send' ? 'Attendi…' : 'Da postare subito, senza aspettare il calendario'}
            <Icon name="send" className="size-5" />
          </Button>
        </section>
      )}
      {!clip.subtitles && (
        <p className="rounded-[4px] bg-sign-dim px-3 py-2 text-sm text-sign">
          Per TikTok servono i sottotitoli: torni al passo «Monta», lasci attivi i sottotitoli e salvi il render.
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}
