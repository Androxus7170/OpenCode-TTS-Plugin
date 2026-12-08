export const DEFAULT_RATE = 2
export const MIN_RATE = 0.75
export const MAX_RATE = 4
/** Google/WPF playback reaches 4x; SAPI has its own native Rate limit. */
export const MAX_PLAYBACK_RATE = 4
/** System.Speech.Rate is limited to the [-10, 10] range. */
const MAX_SPEECH_RATE = 10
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
  const speech = rate < CALIBRATED_RATE ? Math.round((rate - 1) * 8) : 4 + Math.round((rate - CALIBRATED_RATE) * 4)
  return Math.min(MAX_SPEECH_RATE, speech)
}