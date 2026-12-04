/**
 * «Apri sul picco» (spec M4) in the editor: the clip opens on the streamer's reaction, read from the
 * speech when the server can transcribe it, else on the chat peak alone.
 */
import { proposeColdOpen, withColdOpen } from '../../../../src/core/edl/cold-open.ts'
import { EdlError } from '../../../../src/core/edl/ops.ts'
import type { RoughInput } from '../../../../src/core/edl/rough.ts'
import type { ClipProject } from '../../../../src/core/edl/types.ts'

const SILENT = { words: [], pauses: [], sentenceStarts: [] } as const

/** The edit opening on its peak. Throws EdlError when the edit cuts the peak out. */
export function openOnPeak(project: ClipProject, speech: RoughInput | null, peakAt: number): ClipProject {
  const span = proposeColdOpen(project, speech ?? { map: SILENT, reactionAt: null, peakAt })
  if (!span) throw new EdlError('Il picco è fuori dal montaggio: lo rimetta nella clip per aprirci sopra.')
  return withColdOpen(project, span)
}
