import { z } from 'zod'
import type { ChatLog, ChatMessage } from './types.ts'

/** Only the fields Picco needs from a TwitchDownloaderCLI `chatdownload` JSON export. */
const exportSchema = z.object({
  streamer: z.object({ name: z.string() }).partial().optional(),
  video: z
    .object({ length: z.number(), start: z.number(), end: z.number() })
    .partial()
    .optional(),
  comments: z.array(z.unknown()),
})

const commentSchema = z.object({
  content_offset_seconds: z.number().nonnegative(),
  commenter: z.object({ _id: z.union([z.string(), z.number()]), display_name: z.string().optional(), name: z.string().optional() }),
  message: z.object({ body: z.string() }),
})

type VideoInfo = z.infer<typeof exportSchema>['video']

function toMessage(raw: unknown): ChatMessage[] {
  const parsed = commentSchema.safeParse(raw)
  if (!parsed.success) return []
  const { commenter } = parsed.data
  const user = commenter.display_name?.trim() || commenter.name?.trim()
  return [
    {
      offsetSeconds: parsed.data.content_offset_seconds,
      userId: String(commenter._id),
      ...(user && { user }),
      text: parsed.data.message.body,
    },
  ]
}

function videoDuration(video: VideoInfo): number | null {
  if (video?.length !== undefined && video.length > 0) return video.length
  if (video?.start !== undefined && video.end !== undefined && video.end > video.start) {
    return video.end - video.start
  }
  return null
}

export function parseTwitchDownloaderChat(json: unknown): ChatLog {
  const parsed = exportSchema.safeParse(json)
  if (!parsed.success) {
    throw new Error('Not a TwitchDownloader chat export: expected an object with a "comments" array')
  }

  const messages = parsed.data.comments
    .flatMap(toMessage)
    .sort((a, b) => a.offsetSeconds - b.offsetSeconds)
  const lastOffset = messages.at(-1)?.offsetSeconds ?? 0

  return {
    messages,
    durationSeconds: videoDuration(parsed.data.video) ?? Math.ceil(lastOffset),
    streamer: parsed.data.streamer?.name ?? null,
  }
}
