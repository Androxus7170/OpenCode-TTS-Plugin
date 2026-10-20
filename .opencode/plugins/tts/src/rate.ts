export const DEFAULT_RATE = 1.5
export const MIN_RATE = 0.75
export const MAX_RATE = 2

// shortcut: the table was measured with Microsoft Helena; System.Speech rate is voice-dependent, remeasure if the configured voice changes a lot.
export function toPlaybackRate(multiplier: number): number {
  return Number.isFinite(multiplier) ? Math.min(MAX_RATE, Math.max(MIN_RATE, multiplier)) : DEFAULT_RATE
}

export function toSpeechRate(multiplier: number): number {
  const rate = toPlaybackRate(multiplier)
  if (rate < DEFAULT_RATE) return Math.round((rate - 1) * 8)
  return 4 + Math.round((rate - DEFAULT_RATE) * 4)
}
