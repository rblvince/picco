import { useState } from 'react'
import { api, errorMessage, mediaUrl, type LayoutInput, type RunClip } from '../lib/api.ts'
import { formatClock } from '../lib/format.ts'
import { durationAdvice } from '../../../src/core/clips.ts'
import { MIN_CLIP_SECONDS, type LayoutKind } from '../lib/labels.ts'
import { DEFAULT_FACECAM, type Region } from '../lib/region.ts'
import { FacecamEditor } from './FacecamEditor.tsx'
import { LayoutPicker } from './LayoutPicker.tsx'
import { Button, ErrorNote } from './ui.tsx'

const TRIM_STEP = 0.5

interface ClipEditorProps {
  readonly runId: string
  readonly clip: RunClip
  readonly busy: boolean
  readonly onBusyChange: (busy: boolean) => void
  readonly onSaved: (clip: RunClip) => void
  readonly onClose: () => void
}

export function ClipEditor({ runId, clip, busy, onBusyChange, onSaved, onClose }: ClipEditorProps) {
  const [kind, setKind] = useState<LayoutKind>(clip.layout?.kind ?? 'none')
  const [cam, setCam] = useState<Region>(clip.layout?.kind === 'facecam' ? clip.layout.cam : DEFAULT_FACECAM)
  const [start, setStart] = useState(clip.start)
  const [end, setEnd] = useState(clip.end)
  const [subtitles, setSubtitles] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const layout: LayoutInput = kind === 'facecam' ? { kind, cam } : { kind }
  const tooShort = end - start < MIN_CLIP_SECONDS
  const advice = durationAdvice(end - start)
  const vertical = kind !== 'none'

  const save = async () => {
    if (busy) return
    onBusyChange(true)
    setError(null)
    try {
      const saved = await api.render(runId, clip.rank, { layout, start, end, subtitles: vertical && subtitles })
      onBusyChange(false)
      onSaved(saved)
    } catch (reason: unknown) {
      onBusyChange(false)
      setError(errorMessage(reason))
    }
  }

  return (
    <div className="space-y-4 border-t border-zinc-800 pt-4">
      <LayoutPicker name={`layout-${clip.rank}`} value={kind} onChange={setKind} />
      {kind === 'facecam' && clip.sourceFile && (
        <div className="space-y-1.5">
          <p className="text-xs text-zinc-400">Trascini il riquadro sulla webcam; l&apos;angolo in basso a destra lo ridimensiona.</p>
          <FacecamEditor src={mediaUrl(runId, clip.sourceFile, clip.version)} region={cam} onChange={setCam} />
        </div>
      )}
      <TrimSlider label="Inizio" value={start} min={clip.sourceStart} max={Math.max(clip.sourceStart, end - MIN_CLIP_SECONDS)} onChange={setStart} />
      <TrimSlider label="Fine" value={end} min={Math.min(clip.sourceEnd, start + MIN_CLIP_SECONDS)} max={clip.sourceEnd} onChange={setEnd} />
      <p className="text-xs text-zinc-400 tabular-nums">
        Durata {Math.round((end - start) * 10) / 10}s · picco a {formatClock(clip.peakAt)}
      </p>
      <p aria-live="polite" className="text-xs text-amber-200">
        {advice}
      </p>
      <label className={`flex items-start gap-2 text-sm ${vertical ? 'text-zinc-200' : 'text-zinc-500'}`}>
        <input
          type="checkbox"
          checked={vertical && subtitles}
          disabled={!vertical || busy}
          onChange={(e) => setSubtitles(e.target.checked)}
          className="mt-0.5 accent-(--color-peak)"
        />
        <span>
          Sottotitoli automatici
          <span className="block text-xs text-zinc-400">
            {vertical ? 'Trascrizione con whisper: il primo render della clip richiede più tempo.' : 'Disponibili solo nel formato 9:16.'}
          </span>
        </span>
      </label>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex gap-2">
        <Button tone="primary" onClick={save} disabled={busy || tooShort}>
          {busy ? 'Rendering…' : 'Salva e renderizza'}
        </Button>
        <Button onClick={onClose} disabled={busy}>
          Annulla
        </Button>
      </div>
    </div>
  )
}

interface TrimSliderProps {
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly onChange: (value: number) => void
}

function TrimSlider({ label, value, min, max, onChange }: TrimSliderProps) {
  return (
    <label className="block space-y-1">
      <span className="flex justify-between text-xs text-zinc-400 tabular-nums">
        <span>{label}</span>
        <span>{formatClock(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={TRIM_STEP}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-(--color-peak)"
      />
    </label>
  )
}
