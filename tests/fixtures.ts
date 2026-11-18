import type { ChatMessage } from '../src/core/types.ts'

interface BurstSpec {
  readonly at: number
  readonly seconds: number
  readonly perSecond: number
  readonly text?: string
  readonly users?: number
}

interface SyntheticChatSpec {
  readonly durationSeconds: number
  readonly baselinePerSecond: number
  readonly baselineUsers?: number
  readonly bursts?: readonly BurstSpec[]
}

/** Builds a deterministic chat log: steady background chatter plus optional bursts. */
export function syntheticChat(spec: SyntheticChatSpec): ChatMessage[] {
  const baselineUsers = spec.baselineUsers ?? 20
  const background = Array.from({ length: spec.durationSeconds }, (_, second) =>
    Array.from({ length: spec.baselinePerSecond }, (_, i) => ({
      offsetSeconds: second + i / Math.max(spec.baselinePerSecond, 1),
      userId: `bg-${(second * spec.baselinePerSecond + i) % baselineUsers}`,
      text: 'hello chat',
    })),
  ).flat()

  const bursts = (spec.bursts ?? []).flatMap((burst, burstIndex) =>
    Array.from({ length: burst.seconds * burst.perSecond }, (_, i) => ({
      offsetSeconds: burst.at + i / burst.perSecond,
      userId: `burst${burstIndex}-${i % (burst.users ?? 60)}`,
      text: burst.text ?? 'KEKW KEKW',
    })),
  )

  return [...background, ...bursts].sort((a, b) => a.offsetSeconds - b.offsetSeconds)
}
