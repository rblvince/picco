import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { extentOf } from '../../../../src/core/edl/segments.ts'
import { removeLayer, setAudio, setFinish, setKeyframeEase, setProperty, updateLayer } from '../../../../src/core/edl/ops.ts'
import { MAX_GAIN_DB, MIN_GAIN_DB } from '../../../../src/core/edl/schema.ts'
import { SHAPE_COLORS, TEXT_STYLES, type Box, type ClipProject, type Finish, type Layer, type ShapeLayer, type TextStyle } from '../../../../src/core/edl/types.ts'
import { addShape, addText, fieldsFor, propertyAt, setBorder, setBox, setVisible, toggleKey, tryEdit, type Added } from '../../lib/editor/inspector.ts'
import type { Transport } from '../../lib/editor/transport.ts'
import type { ProjectHistory } from '../../lib/editor/useProjectHistory.ts'
import { ErrorNote } from '../ui.tsx'
import { KeyframeField } from './KeyframeField.tsx'

type Props = {
  readonly project: ClipProject
  readonly transport: Transport
  readonly history: Pick<ProjectHistory, 'apply'>
  readonly selected: string | null
  readonly onSelect: (id: string | null) => void
  readonly disabled: boolean
}

type Edit = (project: ClipProject) => ClipProject

const STYLE_LABELS: Readonly<Record<TextStyle, string>> = { hook: 'Gancio', label: 'Etichetta', plain: 'Semplice' }
const FINISH_LABELS: readonly (readonly [keyof Omit<Finish, 'hookSlot'>, string])[] = [
  ['subtitles', 'Sottotitoli automatici (servono per TikTok)'],
  ['signature', 'Firma Picco'],
  ['punchIn', 'Punch-in sul picco'],
  ['loop', 'Finale in loop'],
  ['zoomCuts', 'Zoom sui tagli (100/112%)'],
]
type ShapeColor = ShapeLayer['color']
const SHAPE_LABELS: Readonly<Record<ShapeColor, string>> = { yellow: 'Giallo', ink: 'Scuro', paper: 'Bianco' }
const BOX_FIELDS: readonly (readonly [keyof Box, string])[] = [
  ['x', 'X'],
  ['y', 'Y'],
  ['width', 'Larghezza'],
  ['height', 'Altezza'],
]
const DEFAULT_BORDER = { px: 6, color: 'yellow' } as const

const INPUT = 'rounded-[4px] bg-hall-3 px-2 py-1 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-sign disabled:opacity-50'

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <fieldset className="space-y-2.5 border-t border-line pt-3">
      <legend className="pr-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{title}</legend>
      {children}
    </fieldset>
  )
}

/**
 * The side panel of spec §7.4: the selected layer's transform at the playhead (◆ keyframes and their curve),
 * when it shows, its border or text; then the finish and the audio gain. An edit the schema would refuse
 * is shown here and never reaches the history.
 */
export function Inspector({ project, transport, history, selected, onSelect, disabled }: Props) {
  const t = useSyncExternalStore(transport.subscribe, transport.vod)
  const [refusal, setRefusal] = useState<string | null>(null)
  const layer = project.layers.find((candidate) => candidate.id === selected) ?? null
  const off = disabled || layer?.locked === true

  const edit = (update: Edit): void => {
    if (disabled) return
    const result = tryEdit(project, update)
    if (!result.ok) return setRefusal(result.message)
    setRefusal(null)
    if (result.project !== project) history.apply(() => result.project)
  }

  const add = (make: (project: ClipProject) => Added): void => {
    if (disabled) return
    const added = make(project)
    edit(() => added.project)
    onSelect(added.id)
  }

  const removable = layer !== null && (layer.kind === 'text' || layer.kind === 'rect') && !off

  return (
    <div className="space-y-4">
      <label className="grid gap-1.5 text-xs text-ink-2">
        Livello
        <select value={selected ?? ''} onChange={(event) => onSelect(event.target.value || null)} className={INPUT}>
          <option value="">Nessuno</option>
          {[...project.layers].reverse().map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name}
              {candidate.locked ? ' (bloccato)' : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-1.5">
        <VisibleButton disabled={disabled} onClick={() => add((p) => addText(p, t))}>
          + Testo
        </VisibleButton>
        <VisibleButton disabled={disabled} onClick={() => add(addShape)}>
          + Rettangolo
        </VisibleButton>
        {removable && (
          <VisibleButton
            disabled={false}
            onClick={() => {
              edit((p) => removeLayer(p, layer.id))
              onSelect(null)
            }}
          >
            Elimina {layer.name}
          </VisibleButton>
        )}
      </div>

      {layer && <LayerFields layer={layer} project={project} t={t} disabled={off} edit={edit} />}

      <Group title="Finitura">
        {FINISH_LABELS.map(([key, label]) => (
          <label key={key} className="flex items-start gap-2 text-sm text-ink-2">
            <input
              type="checkbox"
              checked={project.finish[key] ?? false}
              disabled={disabled}
              onChange={(event) => edit((p) => setFinish(p, { [key]: event.target.checked }))}
              className="mt-0.5 size-4 accent-(--color-sign)"
            />
            <span>{label}</span>
          </label>
        ))}
        <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs text-ink-2">
          Audio
          <input
            type="range"
            min={MIN_GAIN_DB}
            max={MAX_GAIN_DB}
            step={1}
            value={project.audio.gainDb}
            disabled={disabled || project.audio.muted}
            onChange={(event) => edit((p) => setAudio(p, { gainDb: Number(event.target.value) }))}
            className="accent-(--color-sign)"
            aria-valuetext={`${project.audio.gainDb} dB`}
          />
          <span className="text-right font-mono tabular-nums">{project.audio.muted ? 'muto' : `${project.audio.gainDb} dB`}</span>
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input
            type="checkbox"
            checked={project.audio.muted}
            disabled={disabled}
            onChange={(event) => edit((p) => setAudio(p, { muted: event.target.checked }))}
            className="size-4 accent-(--color-sign)"
          />
          Silenzia la clip
        </label>
      </Group>

      {refusal && <ErrorNote>{refusal}</ErrorNote>}
    </div>
  )
}

type LayerProps = {
  readonly layer: Layer
  readonly project: ClipProject
  readonly t: number
  readonly disabled: boolean
  readonly edit: (update: Edit) => void
}

function LayerFields({ layer, project, t, disabled, edit }: LayerProps) {
  const fps = project.source.fps
  const fields = fieldsFor(layer)
  const border = layer.kind === 'video' ? layer.border : null
  return (
    <>
      {fields.length > 0 && (
        <Group title="Trasformazione al playhead">
          {fields.map((field) => {
            const state = propertyAt(layer, field.prop, t, fps)
            const keyTime = state.keyframe?.t
            return (
              <KeyframeField
                key={`${layer.id}-${field.prop}`}
                field={field}
                state={state}
                disabled={disabled}
                onValue={(value) => edit((p) => setProperty(p, layer.id, field.prop, value, t))}
                onToggleKey={() => edit((p) => toggleKey(p, layer.id, field.prop, t))}
                onEase={(ease) => keyTime !== undefined && edit((p) => setKeyframeEase(p, layer.id, field.prop, keyTime, ease))}
              />
            )
          })}
        </Group>
      )}

      <Group title="Visibilità">
        <p className="text-xs text-ink-3">
          {layer.visible ? `Visibile da ${(layer.visible.start - extentOf(project).start).toFixed(2)} s a ${(layer.visible.end - extentOf(project).start).toFixed(2)} s` : 'Sempre visibile'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <VisibleButton disabled={disabled} onClick={() => edit((p) => setVisible(p, layer.id, { start: t, end: layer.visible?.end ?? extentOf(p).end }))}>
            Da qui
          </VisibleButton>
          <VisibleButton disabled={disabled} onClick={() => edit((p) => setVisible(p, layer.id, { start: layer.visible?.start ?? extentOf(p).start, end: t }))}>
            Fino a qui
          </VisibleButton>
          <VisibleButton disabled={disabled || layer.visible === null} onClick={() => edit((p) => setVisible(p, layer.id, null))}>
            Sempre
          </VisibleButton>
        </div>
      </Group>

      {layer.kind === 'video' && (
        <Group title="Bordo">
          <div className="flex items-center gap-2">
            <select
              aria-label="Colore del bordo"
              value={layer.border?.color ?? 'none'}
              disabled={disabled}
              onChange={(event) => {
                const color = event.target.value
                edit((p) => setBorder(p, layer.id, color === 'none' ? null : { px: layer.border?.px ?? DEFAULT_BORDER.px, color: color as 'white' | 'yellow' }))
              }}
              className={INPUT}
            >
              <option value="none">Nessuno</option>
              <option value="yellow">Giallo</option>
              <option value="white">Bianco</option>
            </select>
            {border && (
              <input
                type="number"
                aria-label="Spessore del bordo in pixel"
                min={1}
                max={40}
                value={border.px}
                disabled={disabled}
                onChange={(event) => {
                  const px = Math.round(Number(event.target.value))
                  if (px >= 1 && px <= 40) edit((p) => setBorder(p, layer.id, { ...border, px }))
                }}
                className={`${INPUT} w-20 font-mono tabular-nums`}
              />
            )}
          </div>
        </Group>
      )}

      {layer.kind === 'rect' && (
        <Group title="Rettangolo">
          {BOX_FIELDS.map(([key, label]) => (
            <label key={`${layer.id}-${key}`} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2 text-xs text-ink-2">
              {label}
              <input
                type="number"
                value={layer.box[key]}
                disabled={disabled}
                onChange={(event) => {
                  const value = Number(event.target.value)
                  if (event.target.value !== '' && Number.isFinite(value)) edit((p) => setBox(p, layer.id, { [key]: value }))
                }}
                className={`${INPUT} font-mono tabular-nums`}
              />
            </label>
          ))}
          <select
            aria-label="Colore del rettangolo"
            value={layer.color}
            disabled={disabled}
            onChange={(event) => edit((p) => updateLayer(p, layer.id, (current) => ({ ...current, color: event.target.value as ShapeColor }) as Layer))}
            className={INPUT}
          >
            {SHAPE_COLORS.map((color) => (
              <option key={color} value={color}>
                {SHAPE_LABELS[color]}
              </option>
            ))}
          </select>
        </Group>
      )}

      {layer.kind === 'text' && <TextFields key={layer.id} layer={layer} disabled={disabled} edit={edit} />}
    </>
  )
}

function VisibleButton({ disabled, onClick, children }: { readonly disabled: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-[4px] bg-hall-3 px-2.5 py-1 text-xs text-ink-2 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-sign disabled:opacity-40"
    >
      {children}
    </button>
  )
}

type TextLayerOf = Extract<Layer, { kind: 'text' }>

function TextFields({ layer, disabled, edit }: { readonly layer: TextLayerOf; readonly disabled: boolean; readonly edit: (update: Edit) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const change = (patch: Partial<TextLayerOf>): void => edit((p) => updateLayer(p, layer.id, (current) => ({ ...current, ...patch }) as Layer))
  return (
    <Group title="Testo">
      <textarea
        aria-label="Testo"
        rows={2}
        value={draft ?? layer.text}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== layer.text) change({ text: draft })
          setDraft(null)
        }}
        className={`${INPUT} w-full resize-none`}
      />
      <div className="flex items-center gap-3">
        <select aria-label="Stile del testo" value={layer.style} disabled={disabled} onChange={(event) => change({ style: event.target.value as TextStyle })} className={INPUT}>
          {TEXT_STYLES.map((style) => (
            <option key={style} value={style}>
              {STYLE_LABELS[style]}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" checked={layer.upper} disabled={disabled} onChange={(event) => change({ upper: event.target.checked })} className="size-4 accent-(--color-sign)" />
          Maiuscolo
        </label>
      </div>
    </Group>
  )
}
