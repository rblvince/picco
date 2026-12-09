/**
 * Visual rhythm (spec M5) in the editor: the reaction takes the whole frame around the chat peak, and an
 * emphasis punches in at the playhead. Errors come back in Italian for the editor to show.
 */
import { proposeColdOpen } from '../../../../src/core/edl/cold-open.ts'
import { EdlError } from '../../../../src/core/edl/ops.ts'
import { presetCam } from '../../../../src/core/edl/presets.ts'
import { EMPHASIS_CUT_MESSAGE, emphasisTimes, withEmphasis, withReactionFocus } from '../../../../src/core/edl/rhythm.ts'
import { MAX_EMPHASES } from '../../../../src/core/edl/schema.ts'
import type { ClipProject } from '../../../../src/core/edl/types.ts'
import type { Layout } from '../../../../src/infra/vertical.ts'
import { formatPrecise } from '../format.ts'

const SILENT = { words: [], pauses: [], sentenceStarts: [] } as const

/** The edit with the cam full frame for the beat around the chat peak. Throws EdlError when the edit cuts the peak out. */
export function focusOnPeak(project: ClipProject, layout: Layout | null, peakAt: number): ClipProject {
  const span = proposeColdOpen(project, { map: SILENT, reactionAt: null, peakAt })
  if (!span) throw new EdlError('Il picco è fuori dal montaggio: lo rimetta nella clip per dargli tutto il quadro.')
  return withReactionFocus(project, presetCam(project, layout).region, span)
}

/** The edit with an emphasis toggled at the playhead (VOD seconds). Throws EdlError on a cut moment. */
export function emphasisAt(project: ClipProject, at: number): ClipProject {
  try {
    return withEmphasis(project, at)
  } catch (error: unknown) {
    if (!(error instanceof EdlError)) throw error
    const cut = error.message === EMPHASIS_CUT_MESSAGE
    throw new EdlError(cut ? 'Qui il montaggio ha tagliato: sposti il cursore su un momento della clip.' : `Al massimo ${MAX_EMPHASES} enfasi per clip.`)
  }
}

/** The emphases in output time, as the player reads them (after any cold open); the ones cut out are left out. */
export function emphasisSummary(project: ClipProject): string {
  const times = emphasisTimes(project)
  return times.length === 0 ? 'Nessuna enfasi' : times.map(formatPrecise).join(' · ')
}
