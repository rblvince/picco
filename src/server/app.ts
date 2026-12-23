import { resolve } from 'node:path'
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express'
import { ZodError } from 'zod'
import { parseVodId } from '../infra/twitch.ts'
import type { CaptionWriter } from './caption-writer.ts'
import { fail, ok } from './envelope.ts'
import { HttpError } from './errors.ts'
import { createHouseEditor, isHandEdited, presetContextOf, type HouseEditor } from './house-edit.ts'
import { type LibraryFeature, libraryRouter, syncApproval, syncCaption } from './library-routes.ts'
import type { JobManager } from './jobs.ts'
import type { PreviewRequest, RenderRequest } from './render.ts'
import { getRun, listRuns, mediaPath, readAnalysis, updateClipEdit } from './runs.ts'
import { roughVerdictsBodySchema, type RoughTasteFeature } from './rough-taste.ts'
import type { TasteFeature } from './taste.ts'
import type { ClipProject } from '../core/edl/types.ts'
import { clipOf, type ProjectPreviewRequest } from './project-render.ts'
import type { ClipSpeech } from './speech.ts'
import {
  newRunSchema,
  previewBodySchema,
  projectPreviewBodySchema,
  projectRenderBodySchema,
  rankSchema,
  renderBodySchema,
  reviewBodySchema,
} from './schemas.ts'
import { type TikTokFeature, tiktokRouter } from './tiktok-routes.ts'

const BODY_LIMIT = '16kb'
/** A project carries every layer and keyframe of a clip: only its own routes accept this much. */
const PROJECT_BODY_LIMIT = '256kb'
const PROJECT_ROUTES = /^\/api\/runs\/[^/]+\/clips\/[^/]+\/(project|render|preview)$/
const ALLOWED_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
/** Each preview spawns ffmpeg: a couple at a time keeps a dragged webcam box from piling them up. */
const MAX_PARALLEL_PREVIEWS = 2
const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** The editor's projects (spec §9); bodies stay untrusted until the feature validates them against the clip. */
export interface ProjectFeature {
  readonly open: (runId: string, rank: number) => Promise<ClipProject>
  readonly save: (runId: string, rank: number, body: unknown) => Promise<{ revision: number }>
  readonly render: (runId: string, rank: number, project: unknown) => Promise<unknown>
  readonly preview: (runId: string, rank: number, request: ProjectPreviewRequest) => Promise<Buffer>
  /** Absolute path of the clip's playback proxy, encoded first when missing or stale (409 while encoding). */
  readonly proxy: (runId: string, rank: number) => Promise<string>
  /** What is said in the clip, on the VOD clock, for the rough cut (503 without whisper). */
  readonly speech: (runId: string, rank: number) => Promise<ClipSpeech>
}

/** The new bodies carry a `project`; anything else is the legacy layout form. */
const hasProject = (body: unknown): boolean => typeof body === 'object' && body !== null && 'project' in body

export interface AppDeps {
  readonly outputRoot: string
  readonly jobs: JobManager
  readonly render: (runId: string, rank: number, request: RenderRequest) => Promise<unknown>
  /** JPEG still of a clip in a 9:16 layout; omitted, the preview route answers 503. */
  readonly preview?: (runId: string, rank: number, request: PreviewRequest) => Promise<Buffer>
  /** Editor projects; omitted, the project routes answer 503. */
  readonly projects?: ProjectFeature
  /** Built web app to serve; omitted in development (Vite serves it). */
  readonly staticDir?: string
  readonly logError?: (error: unknown) => void
  /** Present only when GEMINI_API_KEY or ANTHROPIC_API_KEY is configured. */
  readonly captions?: CaptionWriter
  /** Present only when TikTok credentials are configured. */
  readonly tiktok?: TikTokFeature
  /** Clip library and publishing calendar; omitted, its routes answer 503 and approval does not queue. */
  readonly library?: LibraryFeature
  /** Taste measurements and dataset; omitted, its routes answer 503. */
  readonly taste?: TasteFeature
  /** What «Sgrossa» learns from the applied proposals; omitted, its routes answer 503. */
  readonly roughTaste?: RoughTasteFeature
  /** Approving a clip edits and renders it in the house style (needs `projects`); off, approving only records. */
  readonly houseStyle?: boolean
}

/** Blocks DNS-rebinding: a hostile page resolving its own domain to 127.0.0.1 sends a foreign Host. */
const localhostOnly: RequestHandler = (req, res, next) => {
  if (ALLOWED_HOSTS.has(req.hostname)) return next()
  fail(res, 403, 'Picco only answers on localhost')
}

/** HTML forms cannot send application/json cross-origin without a CORS preflight, which we never grant. */
const jsonWritesOnly: RequestHandler = (req, res, next) => {
  if (!WRITE_METHODS.has(req.method) || req.is('application/json')) return next()
  fail(res, 415, 'Send a JSON body (Content-Type: application/json)')
}

function parseVod(input: string): string {
  try {
    return parseVodId(input)
  } catch (error: unknown) {
    throw new HttpError(400, error instanceof Error ? error.message : 'Invalid Twitch VOD')
  }
}

const statusOf = (error: unknown): number | null => {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null
  const { status } = error as { status: unknown }
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null
}

export function errorHandler(logError: (error: unknown) => void): ErrorRequestHandler {
  return (error: unknown, _req, res, next) => {
    // A stream already under way (a video the browser stopped loading) cannot get an error envelope:
    // Express's own handler closes the connection.
    if (res.headersSent) return next(error)
    if (error instanceof HttpError) {
      if (error.status >= 500) logError(error)
      return fail(res, error.status, error.message)
    }
    if (error instanceof ZodError) return fail(res, 400, error.issues[0]?.message ?? 'Invalid request')
    const clientStatus = statusOf(error)
    if (clientStatus !== null) return fail(res, clientStatus, 'Invalid request body')
    logError(error)
    // The detail (stderr, paths) goes to the log only; the browser gets a fixed message.
    fail(res, 500, 'Internal server error: see the server log')
  }
}

function projectFeature(deps: AppDeps): ProjectFeature {
  if (!deps.projects) throw new HttpError(503, 'Editor projects unavailable')
  return deps.projects
}

/** Validates the render body (project or legacy form) before the lock is taken; the work runs later. */
function renderTask(deps: AppDeps, runId: string, rank: number, body: unknown): () => Promise<unknown> {
  if (hasProject(body)) {
    const { project } = projectRenderBodySchema.parse(body)
    const projects = projectFeature(deps)
    return () => projects.render(runId, rank, project)
  }
  const request = renderBodySchema.parse(body)
  return () => deps.render(runId, rank, request)
}

function previewTask(deps: AppDeps, runId: string, rank: number, body: unknown): () => Promise<Buffer> {
  if (hasProject(body)) {
    const request = projectPreviewBodySchema.parse(body)
    const projects = projectFeature(deps)
    return () => projects.preview(runId, rank, request)
  }
  const request = previewBodySchema.parse(body)
  const preview = deps.preview
  if (!preview) throw new HttpError(503, 'Format preview unavailable')
  return () => preview(runId, rank, request)
}

const renderKey = (runId: string, rank: number): string => `${runId}#${rank}`

interface HouseWiring {
  readonly root: string
  readonly rendering: Set<string>
  readonly refreshOutbox: (runId: string, rank: number) => Promise<string | null>
}

/** The queue that edits approved clips, sharing the render lock with the editor's own renders. */
function houseEditorOf(deps: AppDeps, wiring: HouseWiring): HouseEditor | null {
  const projects = deps.projects
  if (!deps.houseStyle || !projects) return null
  const { root, rendering } = wiring
  return createHouseEditor({
    open: projects.open,
    handEdited: async (runId, rank, project) => isHandEdited((await clipOf(root, runId, rank)).clip, project),
    save: projects.save,
    render: projects.render,
    speech: projects.speech,
    context: async (runId, rank, project) => {
      const { run, clip } = await clipOf(root, runId, rank)
      return presetContextOf(run, clip, project)
    },
    tuning: async () => deps.roughTaste?.tuning(),
    lock: (key) => {
      if (rendering.has(key)) return false
      rendering.add(key)
      return true
    },
    unlock: (key) => {
      rendering.delete(key)
    },
    done: async (runId, rank) => {
      await wiring.refreshOutbox(runId, rank)
    },
    logError: deps.logError ?? (() => {}),
  })
}

function apiRouter(deps: AppDeps, root: string): express.Router {
  const api = express.Router()
  /** Clips with a render in flight: a second one would redo minutes of work and race on the output file. */
  const rendering = new Set<string>()

  /**
   * Keeps `da-pubblicare` in step with the clip and answers the caption it exported (null when nothing
   * was exported). A failed export is logged, never fails the edit itself.
   */
  const refreshOutbox = async (runId: string, rank: number): Promise<string | null> => {
    try {
      return (await deps.library?.outbox?.sync({ runId, rank }))?.caption ?? null
    } catch (error: unknown) {
      deps.logError?.(error)
      return null
    }
  }
  let previewsRunning = 0
  const house = houseEditorOf(deps, { root, rendering, refreshOutbox })

  api.get('/runs', async (_req, res) => ok(res, await listRuns(root)))
  api.get('/runs/:id', async (req, res) => {
    const run = await getRun(root, req.params.id)
    const clips = run.clips.map((clip) => ({
      ...clip,
      rendering: rendering.has(renderKey(run.id, clip.rank)),
      editing: house?.state(run.id, clip.rank) ?? null,
    }))
    ok(res, { ...run, clips })
  })

  const taste = (): TasteFeature => {
    if (!deps.taste) throw new HttpError(503, 'Taste measurements unavailable')
    return deps.taste
  }
  api.post('/runs/:id/measure', async (req, res) => {
    const feature = taste()
    await readAnalysis(root, req.params.id) // 400 for a bad id, 404 for a missing run
    ok(res, feature.start(req.params.id), 202)
  })
  api.get('/runs/:id/measure', (req, res) => {
    const status = taste().status(req.params.id)
    if (!status) throw new HttpError(404, `Run ${req.params.id} has not been measured since the server started`)
    ok(res, status)
  })
  api.get('/taste/dataset', async (_req, res) => ok(res, await taste().dataset()))

  const roughTaste = (): RoughTasteFeature => {
    if (!deps.roughTaste) throw new HttpError(503, 'Rough cut taste unavailable')
    return deps.roughTaste
  }
  api.get('/taste/rough', async (_req, res) => ok(res, await roughTaste().tuning()))
  api.post('/taste/rough', async (req, res) => {
    const feature = roughTaste()
    const { verdicts } = roughVerdictsBodySchema.parse(req.body)
    await feature.record(verdicts)
    ok(res, { recorded: verdicts.length }, 201)
  })

  api.patch('/runs/:id/clips/:rank', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    const { status, caption, reasons } = reviewBodySchema.parse(req.body)
    // A new decision replaces the old reasons: none unless this rejection gives some.
    const decision = status && { status, reasons: reasons ?? [] }
    const clip = await updateClipEdit(root, req.params.id, rank, { ...decision, ...(caption !== undefined && { caption }) })
    if (status && deps.library) await syncApproval(deps.library, { runId: req.params.id, rank }, status)
    const exported = status || caption !== undefined ? await refreshOutbox(req.params.id, rank) : null
    if (caption !== undefined && exported !== null && deps.library) {
      await syncCaption(deps.library, { runId: req.params.id, rank }, exported)
    }
    if (status === 'approved') house?.enqueue(req.params.id, rank)
    else if (status) house?.cancel(req.params.id, rank)
    // The live state comes back with the decision, so the page starts following the house edit at once.
    ok(res, { ...clip, rendering: rendering.has(renderKey(req.params.id, rank)), editing: house?.state(req.params.id, rank) ?? null })
  })

  api.post('/runs/:id/clips/:rank/captions', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    if (!deps.captions) throw new HttpError(503, 'Didascalie AI non configurate: aggiungi GEMINI_API_KEY (gratuita) in .env e riavvia Picco')
    ok(res, await deps.captions.suggest(req.params.id, rank))
  })

  const projectsOf = (): ProjectFeature => projectFeature(deps)

  api.get('/runs/:id/clips/:rank/project', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    ok(res, await projectsOf().open(req.params.id, rank))
  })

  api.put('/runs/:id/clips/:rank/project', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    ok(res, await projectsOf().save(req.params.id, rank, req.body))
  })

  api.get('/runs/:id/clips/:rank/speech', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    ok(res, await projectsOf().speech(req.params.id, rank))
  })

  api.get('/runs/:id/clips/:rank/proxy', async (req, res, next) => {
    const rank = rankSchema.parse(req.params.rank)
    const path = await projectsOf().proxy(req.params.id, rank)
    res.sendFile(path, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } }, (error) => {
      if (error && !res.headersSent) next(error)
    })
  })

  api.post('/runs/:id/clips/:rank/render', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    const task = renderTask(deps, req.params.id, rank, req.body)
    const key = renderKey(req.params.id, rank)
    if (rendering.has(key)) throw new HttpError(409, `A render is already running for clip ${rank}`)
    rendering.add(key)
    try {
      const result = await task()
      await refreshOutbox(req.params.id, rank)
      ok(res, result)
    } finally {
      rendering.delete(key)
    }
  })

  api.post('/runs/:id/clips/:rank/preview', async (req, res) => {
    const rank = rankSchema.parse(req.params.rank)
    const task = previewTask(deps, req.params.id, rank, req.body)
    if (previewsRunning >= MAX_PARALLEL_PREVIEWS) throw new HttpError(429, 'Too many previews at once, try again in a moment')
    previewsRunning += 1
    try {
      const image = await task()
      res.set('Cache-Control', 'no-store').type('image/jpeg').send(image)
    } finally {
      previewsRunning -= 1
    }
  })

  api.get('/runs/:id/media/:file', async (req, res, next) => {
    const path = await mediaPath(root, req.params.id, req.params.file)
    res.sendFile(path, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } }, (error) => {
      if (error && !res.headersSent) next(error)
    })
  })

  api.post('/jobs', (req, res) => {
    const body = newRunSchema.parse(req.body)
    ok(res, deps.jobs.start({ vodId: parseVod(body.vod), maxClips: body.top, layout: body.layout }), 202)
  })
  api.get('/jobs', (_req, res) => ok(res, deps.jobs.list()))
  api.get('/jobs/:id', (req, res) => {
    const job = deps.jobs.get(req.params.id)
    if (!job) throw new HttpError(404, `Job ${req.params.id} not found`)
    ok(res, job)
  })

  api.use((_req, res) => fail(res, 404, 'Unknown API route'))
  return api
}

export function createApp(deps: AppDeps): Express {
  const root = resolve(deps.outputRoot)
  const logError = deps.logError ?? ((error: unknown) => process.stderr.write(`[picco] ${String(error)}\n`))
  const app = express()
  app.disable('x-powered-by')
  app.use(localhostOnly)
  app.use(jsonWritesOnly)
  app.use(PROJECT_ROUTES, express.json({ limit: PROJECT_BODY_LIMIT }))
  app.use(express.json({ limit: BODY_LIMIT }))
  app.use(tiktokRouter(deps.tiktok))
  app.use(libraryRouter(deps.library))
  app.use('/api', apiRouter(deps, root))

  if (deps.staticDir) {
    const staticDir = resolve(deps.staticDir)
    app.use(express.static(staticDir))
    app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: staticDir }))
  }

  app.use(errorHandler(logError))
  return app
}
