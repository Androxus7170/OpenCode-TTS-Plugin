import { describe, expect, test } from "bun:test"
import { toSpeechRate } from "../src/rate.ts"

describe("rate multiplier to System.Speech rate", () => {
  const cases: Array<{ name: string; multiplier: number; expected: number }> = [
    { name: "1.0 is the engine default", multiplier: 1, expected: 0 },
    { name: "1.5 is the measured default", multiplier: 1.5, expected: 4 },
    { name: "2.0 is the measured upper bound", multiplier: 2, expected: 6 },
    { name: "0.75 is the lower bound", multiplier: 0.75, expected: -2 },
    { name: "1.25 interpolates between 1.0 and 1.5", multiplier: 1.25, expected: 2 },
    { name: "1.75 interpolates between 1.5 and 2.0", multiplier: 1.75, expected: 5 },
    { name: "below the range clamps to 0.75", multiplier: 0.5, expected: -2 },
    { name: "above the range clamps to 2.0", multiplier: 2.5, expected: 6 },
    { name: "a non-number falls back to the default", multiplier: Number.NaN, expected: 4 },
  ]

  for (const { name, multiplier, expected } of cases) {
    test(name, () => {
      expect(toSpeechRate(multiplier)).toBe(expected)
    })
  }
})
