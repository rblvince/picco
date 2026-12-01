import { MAX_CAPTION_LENGTH } from '../core/caption.ts'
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

const blur = z.object({ kind: z.literal('blur') })
const crop = z.object({ kind: z.literal('crop') })
const facecam = z.object({ kind: z.literal('facecam'), cam: regionSchema })

/** A stored vertical layout (null, kept outside the schema, means horizontal). */
export const layoutSchema: z.ZodType<Layout> = z.discriminatedUnion('kind', [blur, crop, facecam])

/** Layout as sent by the client: `{ kind: 'none' }` keeps the clip horizontal. */
export const layoutInputSchema = z
  .discriminatedUnion('kind', [blur, crop, facecam, z.object({ kind: z.literal('none') })])
  .transform((layout): Layout | null => (layout.kind === 'none' ? null : layout))

export const clipStatusSchema = z.enum(['pending', 'approved', 'rejected'])
export type ClipStatus = z.infer<typeof clipStatusSchema>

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
  })
  .strict()
  .refine((body) => body.status !== undefined || body.caption !== undefined, { message: 'Nothing to update' })

export const renderBodySchema = z
  .object({
    layout: layoutInputSchema,
    start: z.number().nonnegative(),
    end: z.number().positive(),
    subtitles: z.boolean().default(false),
  })
  .refine((body) => body.end > body.start, { message: 'end must be after start' })

export const rankSchema = z.coerce.number().int().min(1).max(99)
