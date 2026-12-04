/**
 * What the user kept of each «Sgrossa» proposal (spec M8), on disk in `output/.picco/rough-verdicts.json`, and
 * the tuning learned from it. Only the latest choices are kept, so the proposal follows today's habits.
 */
import { join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_ROUGH_TUNING, ROUGH_REASONS, type RoughTuning } from '../core/edl/rough.ts'
import { learnRoughTuning, type RoughVerdict } from '../core/edl/rough-taste.ts'
import { readJson, writeJson, type OnDamaged } from './library-store.ts'

export const MAX_STORED_VERDICTS = 2000
/** One proposal never lists more cuts than this; 250 also keeps the body under the server's 16 KB limit. */
const MAX_VERDICTS_PER_PROPOSAL = 250
/** No cut is longer than a whole VOD clip window. */
const MAX_CUT_SECONDS = 600
const FILE = 'rough-verdicts.json'

const verdictSchema = z.object({
  reason: z.enum(ROUGH_REASONS),
  seconds: z.number().min(0).max(MAX_CUT_SECONDS),
  accepted: z.boolean(),
})

/** The body of `POST /api/taste/rough`: the choices of one applied proposal. */
export const roughVerdictsBodySchema = z.object({ verdicts: z.array(verdictSchema).min(1).max(MAX_VERDICTS_PER_PROPOSAL) })

const recordSchema = z.object({ verdicts: z.array(verdictSchema).max(MAX_STORED_VERDICTS) })

export interface RoughTasteFeature {
  record(verdicts: readonly RoughVerdict[]): Promise<void>
  tuning(): Promise<RoughTuning>
}

const ignoreDamaged: OnDamaged = () => {}

export function fileRoughTaste(dir: string, onDamaged: OnDamaged = ignoreDamaged): RoughTasteFeature {
  const path = join(dir, FILE)
  const load = async (): Promise<readonly RoughVerdict[]> => {
    const read = await readJson(path, (input) => recordSchema.safeParse(input), onDamaged)
    return read.status === 'ok' ? read.data.verdicts : []
  }
  /** Writes run one after another: two proposals applied at once both land. */
  let queue: Promise<unknown> = Promise.resolve()
  const record = (verdicts: readonly RoughVerdict[]): Promise<void> => {
    const write = queue.then(async () => {
      const kept = [...(await load()), ...verdicts].slice(-MAX_STORED_VERDICTS)
      await writeJson(dir, path, { verdicts: kept })
    })
    queue = write.catch(() => undefined)
    return write
  }
  const tuning = async (): Promise<RoughTuning> => {
    await queue
    const verdicts = await load()
    return verdicts.length === 0 ? DEFAULT_ROUGH_TUNING : learnRoughTuning(verdicts)
  }
  return { record, tuning }
}
