import { api, ApiError, type ClipSpeech } from '../api.ts'

/** The clip's speech, or null when the server cannot transcribe (no whisper: 503). Other failures throw. */
export async function speechOrNull(runId: string, rank: number): Promise<ClipSpeech | null> {
  try {
    return await api.getSpeech(runId, rank)
  } catch (error: unknown) {
    if (error instanceof ApiError && error.status === 503) return null
    throw error
  }
}
