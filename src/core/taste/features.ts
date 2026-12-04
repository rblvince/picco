/**
 * Taste features: comparable measurements of one clip, used to learn why clips are approved or rejected.
 * Pure functions only. None of them takes the review status, so a measurement can never leak the label.
 */
import { isHypeMessage } from '../signals.ts'
import type { Word } from '../subtitles.ts'
import type { Bucket, ChatMessage } from '../types.ts'

/** The proposed clip window, in VOD seconds, as `analysis.json` records it. */
export interface ClipWindow {
  readonly start: number
  readonly end: number
  readonly peakAt: number
  readonly score: number
}

export interface ChatFeatures {
  readonly score: number
  /** Busiest bucket inside the clip divided by the median bucket of the whole run. */
  readonly peakSharpness: number
  readonly messagesPerSecond: number
  readonly uniqueChatters: number
  /** Share of messages with laughter or hype emotes. */
  readonly laughShare: number
  /** Share of messages equal to the most repeated one (case-insensitive). */
  readonly topReactionShare: number
  /** Share of messages written all in capitals. */
  readonly capsShare: number
}

export interface SpeechFeatures {
  readonly wordsPerSecond: number
  readonly silenceShare: number
  readonly longestSilence: number
  /** Words starting in the seconds just before the peak. */
  readonly wordsBeforePeak: number
}

export interface MediaFeatures {
  /** Integrated loudness of the source clip; null when ffmpeg printed no summary. */
  readonly integratedLufs: number | null
  readonly loudnessRange: number | null
  readonly blackShare: number
  readonly sceneChangesPerMinute: number
}

export interface ContextFeatures {
  readonly streamer: string | null
  readonly duration: number
  /** Where the peak falls inside the clip, 0–1. */
  readonly peakOffset: number
  /** Where the clip starts inside the VOD, 0–1. */
  readonly vodPosition: number
}

/** How far before the peak `wordsBeforePeak` looks. */
export const BEFORE_PEAK_SECONDS = 3
const SECONDS_PER_MINUTE = 60

interface Span {
  readonly start: number
  readonly end: number
}

const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 0)

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const upper = sorted[mid] ?? 0
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? upper) + upper) / 2 : upper
}

const inWindow = (seconds: number, clip: ClipWindow): boolean => seconds >= clip.start && seconds < clip.end

const isShouted = (text: string): boolean => /\p{L}/u.test(text) && text === text.toUpperCase() && text !== text.toLowerCase()

function topRepeats(texts: readonly string[]): number {
  const counts = new Map<string, number>()
  for (const text of texts) {
    const key = text.trim().toLowerCase()
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Math.max(0, ...counts.values())
}

export function chatFeatures(clip: ClipWindow, buckets: readonly Bucket[], messages: readonly ChatMessage[]): ChatFeatures {
  const duration = clip.end - clip.start
  const texts = messages.filter((m) => inWindow(m.offsetSeconds, clip)).map((m) => m.text)
  const chatters = messages.filter((m) => inWindow(m.offsetSeconds, clip)).map((m) => m.userId)
  const busiest = Math.max(0, ...buckets.filter((b) => inWindow(b.start, clip)).map((b) => b.messages))
  return {
    score: clip.score,
    peakSharpness: ratio(busiest, median(buckets.map((b) => b.messages))),
    messagesPerSecond: ratio(texts.length, duration),
    uniqueChatters: new Set(chatters).size,
    laughShare: ratio(texts.filter(isHypeMessage).length, texts.length),
    topReactionShare: ratio(topRepeats(texts), texts.length),
    capsShare: ratio(texts.filter(isShouted).length, texts.length),
  }
}

export interface SpeechWindow {
  /** Clip length in seconds. */
  readonly duration: number
  /** Peak time in seconds from the start of the clip. */
  readonly peakAt: number
}

/** Speech intervals clamped to the clip and merged where they overlap. */
function speechSpans(words: readonly Word[], duration: number): Span[] {
  const spans = words
    .map((w) => ({ start: Math.max(0, w.start), end: Math.min(duration, w.end) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start)
  return spans.reduce<Span[]>((merged, span) => {
    const last = merged.at(-1)
    if (last && span.start <= last.end) return [...merged.slice(0, -1), { start: last.start, end: Math.max(last.end, span.end) }]
    return [...merged, span]
  }, [])
}

/** Lengths of the silent stretches between speech spans, the clip edges included. */
function silences(spans: readonly Span[], duration: number): number[] {
  const starts = [0, ...spans.map((s) => s.end)]
  const ends = [...spans.map((s) => s.start), duration]
  return starts.map((start, i) => (ends[i] ?? duration) - start).filter((gap) => gap > 0)
}

export function speechFeatures(words: readonly Word[], window: SpeechWindow): SpeechFeatures {
  const { duration, peakAt } = window
  const spans = speechSpans(words, duration)
  const spoken = spans.reduce((total, s) => total + (s.end - s.start), 0)
  return {
    wordsPerSecond: ratio(words.length, duration),
    silenceShare: duration > 0 ? 1 - spoken / duration : 0,
    longestSilence: Math.max(0, ...silences(spans, duration)),
    wordsBeforePeak: words.filter((w) => w.start >= peakAt - BEFORE_PEAK_SECONDS && w.start < peakAt).length,
  }
}

function summaryNumber(summary: string, pattern: RegExp): number | null {
  const value = Number(pattern.exec(summary)?.[1])
  return Number.isFinite(value) ? value : null
}

/**
 * Reads one ffmpeg pass with `ebur128`, `blackdetect` and `select=gt(scene,…),showinfo` from its stderr.
 * Loudness is taken from the final summary only, never from the per-frame lines.
 */
export function mediaFeatures(stderr: string, duration: number): MediaFeatures {
  const summaryAt = stderr.lastIndexOf('Summary:')
  const summary = summaryAt >= 0 ? stderr.slice(summaryAt) : ''
  const black = [...stderr.matchAll(/black_duration:([\d.]+)/g)].reduce((total, m) => total + (Number(m[1]) || 0), 0)
  const scenes = stderr.split('\n').filter((line) => line.includes('Parsed_showinfo') && line.includes('pts_time:')).length
  return {
    integratedLufs: summaryNumber(summary, /\bI:\s+(-?[\d.]+) LUFS/),
    loudnessRange: summaryNumber(summary, /\bLRA:\s+([\d.]+) LU/),
    blackShare: Math.min(1, ratio(black, duration)),
    sceneChangesPerMinute: ratio(scenes * SECONDS_PER_MINUTE, duration),
  }
}

export interface VodContext {
  readonly vodDuration: number
  readonly streamer: string | null
}

export function contextFeatures(clip: ClipWindow, vod: VodContext): ContextFeatures {
  const duration = clip.end - clip.start
  return {
    streamer: vod.streamer,
    duration,
    peakOffset: ratio(clip.peakAt - clip.start, duration),
    vodPosition: ratio(clip.start, vod.vodDuration),
  }
}
