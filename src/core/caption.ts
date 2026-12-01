/** TikTok caption limit (characters). */
export const MAX_CAPTION_LENGTH = 2200
/** Twitch logins are at most 25 characters. */
const MAX_LOGIN_LENGTH = 25
export const BASE_HASHTAGS = ['#twitchitalia', '#clipitaliane', '#twitch', '#streamer']

export interface CaptionInput {
  readonly streamer: string | null
}

export const toLogin = (name: string): string => name.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, MAX_LOGIN_LENGTH)

/** Caption to paste when finishing the TikTok draft: credits the streamer and adds Italian Twitch hashtags. */
export function buildCaption({ streamer }: CaptionInput): string {
  const login = streamer ? toLogin(streamer) : ''
  if (!login) return ['Clip da una live Twitch 🎮', '', BASE_HASHTAGS.join(' ')].join('\n')

  const lines = [
    `${login} in live su Twitch 🎮`,
    `📺 twitch.tv/${login}`,
    '',
    [`#${login}`, ...BASE_HASHTAGS].join(' '),
  ]
  return lines.join('\n').slice(0, MAX_CAPTION_LENGTH)
}
