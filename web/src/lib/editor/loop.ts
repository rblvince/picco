/**
 * Smart loop (spec M8) in the editor: the clip ends on a clean stop read from the speech, and is marked to
 * loop; without the speech it is only marked, the cut left as it is.
 */
import { withLoopTail } from '../../../../src/core/edl/loop.ts'
import type { RoughInput } from '../../../../src/core/edl/rough.ts'
import type { ClipProject } from '../../../../src/core/edl/types.ts'

export function closeLoop(project: ClipProject, speech: RoughInput | null): ClipProject {
  return withLoopTail(project, speech?.map.words ?? [])
}

/** The clip no longer loops; its cut stays. */
export function openLoop(project: ClipProject): ClipProject {
  return project.finish.loop ? { ...project, finish: { ...project.finish, loop: false } } : project
}
