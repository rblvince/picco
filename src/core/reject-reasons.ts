/** Why a clip was turned down: labels for learning the user's taste. Order = chip order = keys 1–7. */
export const REJECT_REASONS = ['nothing-happens', 'missing-context', 'weak-audio', 'duplicate', 'off-topic', 'bad-video', 'other'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]
export const MAX_REJECT_REASONS = 3
