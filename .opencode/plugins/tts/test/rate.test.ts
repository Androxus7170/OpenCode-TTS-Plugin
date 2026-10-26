import { describe, expect, test } from "bun:test"
import { DEFAULT_RATE, MAX_PLAYBACK_RATE, MAX_RATE, toPlaybackRate, toSpeechRate } from "../src/rate.ts"

describe("rate bounds", () => {
  test("2.0 is the configured default", () => {
    expect(DEFAULT_RATE).toBe(2)
  })

  test("4.0 is the configured maximum", () => {
    expect(MAX_RATE).toBe(4)
  })

  test("Google playback is capped at 4.0", () => {
    expect(MAX_PLAYBACK_RATE).toBe(4)
  })
})

describe("rate multiplier to System.Speech rate", () => {
  const cases: Array<{ name: string; multiplier: number; expected: number }> = [
    { name: "1.0 is the engine default", multiplier: 1, expected: 0 },
    { name: "1.5 is the measurement anchor", multiplier: 1.5, expected: 4 },
    { name: "2.0 is the measured upper bound", multiplier: 2, expected: 6 },
    { name: "2.5 interpolates above the measured bound", multiplier: 2.5, expected: 8 },
    { name: "3.0 reaches the SAPI native maximum", multiplier: 3, expected: 10 },
    { name: "4.0 is the configured maximum", multiplier: 4, expected: 10 },
    { name: "0.75 is the lower bound", multiplier: 0.75, expected: -2 },
    { name: "1.25 interpolates between 1.0 and 1.5", multiplier: 1.25, expected: 2 },
    { name: "1.75 interpolates between 1.5 and 2.0", multiplier: 1.75, expected: 5 },
    { name: "below the range clamps to 0.75", multiplier: 0.5, expected: -2 },
    { name: "above the range clamps to 4.0", multiplier: 4.5, expected: 10 },
    { name: "a non-number falls back to the default", multiplier: Number.NaN, expected: 6 },
  ]

  for (const { name, multiplier, expected } of cases) {
    test(name, () => {
      expect(toSpeechRate(multiplier)).toBe(expected)
    })
  }
})

describe("rate multiplier to Google playback rate", () => {
  const cases: Array<{ name: string; multiplier: number; expected: number }> = [
    { name: "1.0 is the engine default", multiplier: 1, expected: 1 },
    { name: "1.5 remains a valid midpoint", multiplier: 1.5, expected: 1.5 },
    { name: "2.0 remains valid", multiplier: 2, expected: 2 },
    { name: "3.0 is below the Google maximum", multiplier: 3, expected: 3 },
    { name: "4.0 is the Google upper bound", multiplier: 4, expected: 4 },
    { name: "above the range clamps to 4.0", multiplier: 4.5, expected: 4 },
    { name: "below the range clamps to 0.75", multiplier: 0.5, expected: 0.75 },
    { name: "a non-number falls back to the default", multiplier: Number.NaN, expected: 2 },
  ]

  for (const { name, multiplier, expected } of cases) {
    test(name, () => {
      expect(toPlaybackRate(multiplier)).toBe(expected)
    })
  }
})
