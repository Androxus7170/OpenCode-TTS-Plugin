export const DEFAULT_RATE = 2
export const MIN_RATE = 0.75
export const MAX_RATE = 3
/** Google/WPF playback tops out at 2x; SAPI accepts the whole range. */
export const MAX_PLAYBACK_RATE = 2
/** Anchor of the measured System.Speech table, not the configured default: Rate 4 ≈ 1.54x with Helena. */
const CALIBRATED_RATE = 1.5

const clamp = (value: number, max: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(MIN_RATE, value)) : DEFAULT_RATE

// shortcut: the table was measured with Microsoft Helena; System.Speech rate is voice-dependent, remeasure if the configured voice changes a lot.
export function toPlaybackRate(multiplier: number): number {
  return clamp(multiplier, MAX_PLAYBACK_RATE)
}

export function toSpeechRate(multiplier: number): number {
  const rate = clamp(multiplier, MAX_RATE)
  if (rate < CALIBRATED_RATE) return Math.round((rate - 1) * 8)
  return 4 + Math.round((rate - CALIBRATED_RATE) * 4)
}