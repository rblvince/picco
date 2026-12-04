/** Sound design in the editor (spec M6): the default proposal and how the panel names what is there. */
import { EdlError } from '../../../../src/core/edl/ops.ts'
import { proposeCues, withCues } from '../../../../src/core/edl/sound.ts'
import { SOUNDS, type ClipProject, type Sound } from '../../../../src/core/edl/types.ts'

/** The edit with a whoosh on every shot change and an impact on every emphasis. Throws EdlError when there is none. */
export function proposeSounds(project: ClipProject): ClipProject {
  const cues = proposeCues(project)
  if (cues.length === 0) throw new EdlError('Nessun taglio né enfasi da sottolineare: aggiunga un’enfasi o un taglio.')
  return withCues(project, cues)
}

const NAMES: Readonly<Record<Sound, readonly [string, string]>> = {
  whoosh: ['whoosh', 'whoosh'],
  impact: ['impatto', 'impatti'],
}

/** «1 whoosh · 2 impatti», or «Nessun suono». */
export function soundSummary(project: ClipProject): string {
  const cues = project.audio.cues ?? []
  if (cues.length === 0) return 'Nessun suono'
  return SOUNDS
    .map((sound) => [sound, cues.filter((cue) => cue.sound === sound).length] as const)
    .filter(([, count]) => count > 0)
    .map(([sound, count]) => `${count} ${NAMES[sound][count === 1 ? 0 : 1]}`)
    .join(' · ')
}
