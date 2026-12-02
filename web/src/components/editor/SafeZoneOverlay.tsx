import { SAFE_ZONES } from '../../../../src/core/edl/safe-zones.ts'

const OUT_W = 1080
const OUT_H = 1920

/** The parts of the frame TikTok's interface covers, in output pixels (spec §8.4). */
const COVERED = [
  { label: 'Barra in alto', x: 0, y: 0, width: OUT_W, height: SAFE_ZONES.top },
  { label: 'Didascalia e audio', x: 0, y: OUT_H - SAFE_ZONES.bottom, width: OUT_W, height: SAFE_ZONES.bottom },
  { label: 'Pulsanti', x: OUT_W - SAFE_ZONES.right, y: SAFE_ZONES.top, width: SAFE_ZONES.right, height: OUT_H - SAFE_ZONES.top - SAFE_ZONES.bottom },
  { label: 'Margine', x: 0, y: SAFE_ZONES.top, width: SAFE_ZONES.left, height: OUT_H - SAFE_ZONES.top - SAFE_ZONES.bottom },
] as const

/** Shades what TikTok's buttons and captions will cover, so titles and pictures stay clear of it. */
export function SafeZoneOverlay() {
  return (
    <svg viewBox={`0 0 ${OUT_W} ${OUT_H}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
      {COVERED.map((zone) => (
        <rect key={zone.label} x={zone.x} y={zone.y} width={zone.width} height={zone.height} fill="black" fillOpacity={0.35} />
      ))}
      <rect
        x={SAFE_ZONES.left}
        y={SAFE_ZONES.top}
        width={OUT_W - SAFE_ZONES.left - SAFE_ZONES.right}
        height={OUT_H - SAFE_ZONES.top - SAFE_ZONES.bottom}
        fill="none"
        stroke="var(--color-sign, #ffd400)"
        strokeWidth={4}
        strokeDasharray="18 12"
      />
    </svg>
  )
}
