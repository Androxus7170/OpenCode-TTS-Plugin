import { describe, expect, test } from "bun:test"
import { chunkText, MAX_CHUNK } from "../src/chunk.ts"

type Case = {
  readonly name: string
  readonly text: string
  readonly limit?: number
  readonly expected?: readonly string[]
}

const cases: readonly Case[] = [
  {
    name: "groups short sentences into one chunk",
    text: "Uno. Dos. Tres.",
    expected: ["Uno. Dos. Tres."],
  },
  {
    name: "splits before a sentence would exceed the limit",
    text: "Primera frase corta. Segunda frase corta.",
    limit: 20,
    expected: ["Primera frase corta.", "Segunda frase corta."],
  },
  {
    name: "keeps Spanish punctuation and accents",
    text: "¿Qué tal? ¡Muy bien! Mañana seguimos.",
    expected: ["¿Qué tal? ¡Muy bien! Mañana seguimos."],
  },
  {
    name: "splits a long sentence by words",
    text: "alpha beta gamma delta epsilon zeta",
    limit: 29,
    expected: ["alpha beta gamma delta", "epsilon zeta"],
  },
  {
    name: "splits a word longer than the limit by graphemes",
    text: `${"ñ".repeat(20)}!`,
    limit: 8,
    expected: ["ññññññññ", "ññññññññ", "ññññ!"],
  },
  {
    name: "normalizes line breaks between report lines",
    text: "Hola.\n\nMundo.",
    expected: ["Hola. Mundo."],
  },
  {
    name: "returns nothing for empty text",
    text: " \n\t ",
    expected: [],
  },
]

describe("chunkText", () => {
  for (const { name, text, limit, expected } of cases) {
    test(name, () => {
      const chunks = chunkText(text, limit)
      if (expected) expect(chunks).toEqual(expected)
      const max = limit ?? MAX_CHUNK
      for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(max)
    })
  }

  test("never loses text when splitting a long report", () => {
    const sentence = `${"palabra ".repeat(20).trim()}.`
    const text = Array.from({ length: 12 }, () => sentence).join(" ")
    const chunks = chunkText(text)

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK)
    expect(chunks.join(" ")).toBe(text)
  })

  test("keeps an oversized word inside a sentence within the limit", () => {
    const word = "x".repeat(400)
    const chunks = chunkText(`antes ${word} despues`)

    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK)
    expect(chunks.join(" ").replaceAll(" ", "")).toBe(`antes${word}despues`)
  })
})
