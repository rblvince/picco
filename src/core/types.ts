/** A single chat message, positioned by its offset from the start of the VOD. */
export interface ChatMessage {
  readonly offsetSeconds: number
  readonly userId: string
  /** The name the chat shows (display name, else login); absent in exports without it. */
  readonly user?: string
  readonly text: string
}

export interface ChatLog {
  readonly messages: readonly ChatMessage[]
  readonly durationSeconds: number
  readonly streamer: string | null
}

/** Aggregated chat activity for one fixed time window. */
export interface Bucket {
  readonly start: number
  readonly messages: number
  readonly uniqueUsers: number
  /** Distinct users who sent at least one hype message (emotes, laughter, "clip it"). */
  readonly hype: number
}

/** A contiguous stretch of unusually intense chat activity. */
export interface Peak {
  readonly start: number
  readonly end: number
  /** Midpoint of the most intense bucket. */
  readonly peakAt: number
  readonly score: number
}

/** A time range of the VOD worth cutting into a clip. */
export interface Clip {
  readonly start: number
  readonly end: number
  readonly peakAt: number
  readonly score: number
}
