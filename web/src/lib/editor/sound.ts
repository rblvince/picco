/** Sound design in the editor (spec M6): the default proposal and how the panel names what is there. */
import { EdlError } from '../../../../src/core/edl/ops.ts'
import { proposeCues, withCues } from '../../../../src/core/edl/sound.ts'
import type { ClipProject, Sound } from '../../../../src/core/edl/types.ts'

/** The edit with the house's 8-bit sound design (cut sounds, the cold open's rise, the emphasis impact). Throws EdlError when there is none. */
export function proposeSounds(project: ClipProject): ClipProject {
  const cues = proposeCues(project)
  if (cues.length === 0) throw new EdlError('Nessun taglio né enfasi da sottolineare: aggiunga un’enfasi o un taglio.')
  return withCues(project, cues)
}

/** How the panel names each sound: by what it does in the edit. */
const ROLE_OF: Readonly<Record<Sound, Role>> = { whoosh: 'cut', zip: 'cut', blip: 'cut', sweep: 'cut', rise: 'rise', impact: 'impact' }
type Role = 'cut' | 'rise' | 'impact'
const ROLES: readonly Role[] = ['cut', 'rise', 'impact']
const NAMES: Readonly<Record<Role, readonly [string, string]>> = {
  cut: ['stacco', 'stacchi'],
  rise: ['apertura', 'aperture'],
  impact: ['impatto', 'impatti'],
}

/** «2 stacchi · 1 apertura · 1 impatto», or «Nessun suono». */
export function soundSummary(project: ClipProject): string {
  const cues = project.audio.cues ?? []
  if (cues.length === 0) return 'Nessun suono'
  return ROLES
    .map((role) => [role, cues.filter((cue) => ROLE_OF[cue.sound] === role).length] as const)
    .filter(([, count]) => count > 0)
    .map(([role, count]) => `${count} ${NAMES[role][count === 1 ? 0 : 1]}`)
    .join(' · ')
}
