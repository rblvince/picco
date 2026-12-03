import { randomUUID } from 'node:crypto'
import { TikTokError } from '../infra/tiktok/http.ts'
import { open, stat } from 'node:fs/promises'
import { buildCaption } from '../core/caption.ts'
import type { HttpDeps } from '../infra/tiktok/http.ts'
import { fetchPublishStatus, uploadDraft, type VideoSource } from '../infra/tiktok/upload.ts'
import { HttpError } from './errors.ts'
import { getRun, mediaPath } from './runs.ts'

const DEFAULT_POLL_INTERVAL_MS = 5000
const DEFAULT_MAX_POLLS = 60
const DONE_STATUSES: ReadonlySet<string> = new Set(['SEND_TO_USER_INBOX', 'PUBLISH_COMPLETE'])

export type PublishState = 'uploading' | 'processing' | 'inbox' | 'failed'

/** Another send is starting or running: a passing condition, unlike a refusal of the clip itself. */
export class PublisherBusyError extends HttpError {
  constructor() {
    super(409, 'Un altro invio a TikTok è in corso: attendi che finisca')
    this.name = 'PublisherBusyError'
  }
}

export interface PublishJob {
  readonly id: string
  readonly runId: string
  readonly rank: number
  readonly state: PublishState
  /** TikTok publish id, known once the upload is initialised. */
  readonly publishId: string | null
  /** Caption to paste when finishing the draft in the TikTok app. */
  readonly caption: string
  readonly error: string | null
  readonly startedAt: string
  readonly finishedAt: string | null
}

export interface PublisherDeps {
  readonly outputRoot: string
  readonly accessToken: () => Promise<string>
  readonly http: HttpDeps
  readonly sleep?: (ms: number) => Promise<void>
  readonly pollIntervalMs?: number
  readonly maxPolls?: number
  readonly openVideo?: (path: string) => Promise<VideoSource>
  readonly logError?: (error: unknown) => void
  /** Called once per job when it reaches the inbox or fails; the library records the outcome. */
  readonly onSettled?: (job: PublishJob) => void
}

export interface Publisher {
  /** Validates the clip and starts the draft upload in the background. */
  start(runId: string, rank: number): Promise<PublishJob>
  get(id: string): PublishJob | null
  /** Newest first. */
  list(): PublishJob[]
}

/** Reads inclusive byte ranges of a file on disk. */
export async function fileVideoSource(path: string): Promise<VideoSource> {
  const { size } = await stat(path)
  return {
    size,
    async readRange(start, end) {
      const length = end - start + 1
      const handle = await open(path, 'r')
      try {
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await handle.read(buffer, 0, length, start)
        if (bytesRead !== length) throw new Error(`short read at byte ${start}: ${bytesRead}/${length}`)
        return new Uint8Array(buffer.buffer, buffer.byteOffset, length)
      } finally {
        await handle.close()
      }
    },
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/** TikTok codes the creator can act on, explained in Italian; the raw code stays at the end for support. */
const TIKTOK_HINTS: Readonly<Record<string, string>> = {
  spam_risk_too_many_pending_share:
    'Su TikTok ci sono troppe bozze in attesa: apri l’app, vai nelle notifiche della inbox e pubblica o elimina le bozze inviate da Picco, poi riprova (il limite si azzera anche entro 24 ore).',
  spam_risk_too_many_posts: 'Hai raggiunto il limite giornaliero di post di TikTok: riprova domani.',
  spam_risk_user_banned_from_posting: 'TikTok ha sospeso la pubblicazione per questo account: controlla l’app.',
  access_token_invalid: 'Il collegamento a TikTok è scaduto: scollega e ricollega l’account.',
}

function message(error: unknown): string {
  if (error instanceof TikTokError && TIKTOK_HINTS[error.code]) return `${TIKTOK_HINTS[error.code]} (${error.code})`
  return error instanceof Error ? error.message : String(error)
}

export function createPublisher(deps: PublisherDeps): Publisher {
  const sleep = deps.sleep ?? defaultSleep
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const maxPolls = deps.maxPolls ?? DEFAULT_MAX_POLLS
  const openVideo = deps.openVideo ?? fileVideoSource
  const logError = deps.logError ?? (() => {})
  const onSettled = deps.onSettled ?? (() => {})
  const jobs = new Map<string, PublishJob>()
  /** Set synchronously so two concurrent starts cannot both pass the busy check. */
  let starting = false

  const timestamp = (): string => new Date(deps.http.now()).toISOString()
  const update = (id: string, patch: Partial<PublishJob>): void => {
    const current = jobs.get(id)
    if (current) jobs.set(id, { ...current, ...patch })
  }
  const finish = (id: string, patch: Partial<PublishJob>): void => {
    update(id, { ...patch, finishedAt: timestamp() })
    const job = jobs.get(id)
    if (!job) return
    try {
      onSettled(job)
    } catch (error: unknown) {
      logError(error)
    }
  }

  const waitForInbox = async (id: string, publishId: string): Promise<void> => {
    for (let poll = 0; poll < maxPolls; poll += 1) {
      const result = await fetchPublishStatus(await deps.accessToken(), publishId, deps.http)
      if (DONE_STATUSES.has(result.status)) return finish(id, { state: 'inbox' })
      if (result.status === 'FAILED') {
        return finish(id, {
          state: 'failed',
          error: `TikTok ha rifiutato il video: ${result.failReason ?? 'motivo sconosciuto'}`,
        })
      }
      await sleep(pollIntervalMs)
    }
    finish(id, {
      state: 'failed',
      error: 'Conferma non arrivata: controlla le notifiche della inbox TikTok',
    })
  }

  const run = async (id: string, path: string, token: string): Promise<void> => {
    try {
      const publishId = await uploadDraft(token, await openVideo(path), deps.http)
      update(id, { state: 'processing', publishId })
      await waitForInbox(id, publishId)
    } catch (error: unknown) {
      logError(error)
      finish(id, { state: 'failed', error: message(error) })
    }
  }

  return {
    async start(runId, rank) {
      const busy = [...jobs.values()].some((job) => job.state === 'uploading' || job.state === 'processing')
      if (starting || busy) throw new PublisherBusyError()
      starting = true
      try {
        return await createJob(runId, rank)
      } finally {
        starting = false
      }
    },
    get: (id) => jobs.get(id) ?? null,
    list: () => [...jobs.values()].reverse(),
  }

  async function createJob(runId: string, rank: number): Promise<PublishJob> {
    const detail = await getRun(deps.outputRoot, runId)
    const clip = detail.clips.find((c) => c.rank === rank)
    if (!clip) throw new HttpError(404, `Clip ${rank} not found in run ${runId}`)
    if (!clip.file) throw new HttpError(409, 'La clip non è stata tagliata: non c’è un video da inviare')
    if (clip.status !== 'approved') throw new HttpError(409, 'Approva la clip prima di inviarla a TikTok')
    if (!clip.subtitles) throw new HttpError(409, 'Renderizza la clip con i sottotitoli prima di inviarla')
    const path = await mediaPath(deps.outputRoot, runId, clip.file)
    const token = await deps.accessToken()

    const job: PublishJob = {
      id: randomUUID(),
      runId,
      rank,
      state: 'uploading',
      publishId: null,
      caption: clip.caption ?? buildCaption({ streamer: detail.streamer }),
      error: null,
      startedAt: timestamp(),
      finishedAt: null,
    }
    jobs.set(job.id, job)
    void run(job.id, path, token)
    return job
  }
}
