import { MAX_CAPTION_LENGTH } from '../core/caption.ts'
import { MAX_REJECT_REASONS, REJECT_REASONS } from '../core/reject-reasons.ts'
import { z } from 'zod'
import type { Layout } from '../infra/vertical.ts'

const EPSILON = 1e-9
const MAX_CLIPS = 20
const DEFAULT_CLIPS = 5

const fraction = z.number().min(0).max(1)
const size = z.number().gt(0).max(1)

export const regionSchema = z
  .object({ x: fraction, y: fraction, width: size, height: size })
  .refine((r) => r.x + r.width <= 1 + EPSILON && r.y + r.height <= 1 + EPSILON, {
    message: 'The facecam region must fit inside the frame',
  })

const verticalLayouts = [
  z.object({ kind: z.literal('blur') }),
  z.object({ kind: z.literal('blurzoom') }),
  z.object({ kind: z.literal('crop') }),
  z.object({ kind: z.literal('zoom') }),
  z.object({ kind: z.literal('facecam'), cam: regionSchema }),
  z.object({ kind: z.literal('pip'), cam: regionSchema }),
  z.object({ kind: z.literal('reaction'), cam: regionSchema }),
] as const

/** A stored vertical layout (null, kept outside the schema, means horizontal). */
export const layoutSchema: z.ZodType<Layout> = z.discriminatedUnion('kind', verticalLayouts)

/** Layout as sent by the client: `{ kind: 'none' }` keeps the clip horizontal. */
export const layoutInputSchema = z
  .discriminatedUnion('kind', [...verticalLayouts, z.object({ kind: z.literal('none') })])
  .transform((layout): Layout | null => (layout.kind === 'none' ? null : layout))

/** Still frame of a 9:16 layout, `at` seconds into the clip's horizontal source. */
export const previewBodySchema = z.object({
  layout: layoutSchema,
  at: z.number().nonnegative(),
})

/** The project itself is validated against its clip by the project feature, not here. */
export const projectRenderBodySchema = z.object({ project: z.unknown() })

export const projectPreviewBodySchema = z.object({
  project: z.unknown(),
  /** Seconds into the edited clip. */
  at: z.number().nonnegative(),
})

export const clipStatusSchema = z.enum(['pending', 'approved', 'rejected'])
export type ClipStatus = z.infer<typeof clipStatusSchema>

export const rejectReasonSchema = z.enum(REJECT_REASONS)
export const rejectReasonsSchema = z.array(rejectReasonSchema).max(MAX_REJECT_REASONS)

export const newRunSchema = z.object({
  vod: z.string().min(1).max(200),
  top: z.number().int().min(1).max(MAX_CLIPS).default(DEFAULT_CLIPS),
  layout: layoutInputSchema.default({ kind: 'blur' }),
})

export const reviewBodySchema = z
  .object({
    status: clipStatusSchema.optional(),
    /** Blank or null restores the default caption. */
    caption: z
      .string()
      .max(MAX_CAPTION_LENGTH)
      .nullable()
      .optional()
      .transform((value) => (value === undefined ? undefined : value?.trim() || null)),
    /** Only with a rejection: a decision without reasons leaves none. */
    reasons: rejectReasonsSchema.optional(),
  })
  .strict()
  .refine((body) => body.status !== undefined || body.caption !== undefined, { message: 'Nothing to update' })
  .refine((body) => body.reasons === undefined || body.status === 'rejected', { message: 'Reasons go with a rejection', path: ['reasons'] })

/** Parts to remove from the clip, in VOD seconds. */
export const MAX_CUTS = 20
export const cutsSchema = z
  .array(
    z
      .object({ start: z.number().nonnegative(), end: z.number().positive() })
      .strict()
      .refine((cut) => cut.end > cut.start, { message: 'a cut must end after it starts' }),
  )
  .max(MAX_CUTS)

export const renderBodySchema = z
  .object({
    layout: layoutInputSchema,
    start: z.number().nonnegative(),
    end: z.number().positive(),
    subtitles: z.boolean().default(false),
    cuts: cutsSchema.default([]),
  })
  .refine((body) => body.end > body.start, { message: 'end must be after start' })

export const rankSchema = z.coerce.number().int().min(1).max(99)
