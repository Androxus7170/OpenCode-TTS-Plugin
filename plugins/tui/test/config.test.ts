import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadTtsConfig } from "../src/config.ts"
import { DEFAULT_RATE } from "../src/rate.ts"

const systemLanguage = () => Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] || "en"
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "opencode-tts-config-"))
  dirs.push(dir)
  return dir
}

function tempFile(content: string): string {
  const file = join(tempDir(), "opencode-tts.json")
  writeFileSync(file, content)
  return file
}

describe("config loading", () => {
  test("a missing file uses the defaults without warnings", () => {
    const path = join(tempDir(), "missing.json")
    const { config, warnings, found } = loadTtsConfig({}, path)

    expect(found).toBe(false)
    expect(warnings).toEqual([])
    expect(config).toEqual({
      engine: "google",
      rate: 2,
      language: systemLanguage(),
      languageExplicit: false,
      voice: undefined,
    })
  })

  test("a valid file sets every key", () => {
    const path = tempFile(JSON.stringify({ engine: "google", rate: 2.5, language: "es-ES", voice: " Helena " }))
    const { config, warnings, found } = loadTtsConfig({}, path)

    expect(found).toBe(true)
    expect(warnings).toEqual([])
    expect(config).toEqual({
      engine: "google",
      rate: 2.5,
      language: "es",
      languageExplicit: true,
      voice: "Helena",
    })
  })

  test("ignores a UTF-8 BOM", () => {
    const path = tempFile(`\uFEFF${JSON.stringify({ rate: 2 })}`)

    expect(loadTtsConfig({}, path).config.rate).toBe(2)
  })

  test("reads a UTF-16LE file with a BOM", () => {
    const file = join(tempDir(), "opencode-tts.json")
    writeFileSync(
      file,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify({ rate: 2 }), "utf16le")]),
    )

    expect(loadTtsConfig({}, file).config.rate).toBe(2)
  })

  test("an empty file uses the defaults without warnings", () => {
    const defaults = {
      engine: "google",
      rate: DEFAULT_RATE,
      language: systemLanguage(),
      languageExplicit: false,
      voice: undefined,
    }

    for (const content of ["", "\uFEFF"]) {
      const { config, warnings, found } = loadTtsConfig({}, tempFile(content))

      expect(found).toBe(true)
      expect(warnings).toEqual([])
      expect(config).toEqual(defaults)
    }
  })

  test("invalid JSON warns and keeps the defaults", () => {
    const { config, warnings, found } = loadTtsConfig({}, tempFile("{ nope"))

    expect(found).toBe(true)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("JSON inválido")
    expect(config.rate).toBe(DEFAULT_RATE)
  })

  test("a root that is not an object warns", () => {
    const { warnings } = loadTtsConfig({}, tempFile("[]"))

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("objeto JSON")
  })

  test("a read error other than a missing file warns", () => {
    const { warnings, found } = loadTtsConfig({}, tempDir())

    expect(found).toBe(true)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("No se pudo leer")
  })

  test("options win over the file per key", () => {
    const path = tempFile(JSON.stringify({ rate: 2, voice: "Helena" }))
    const { config } = loadTtsConfig({ rate: 0.9 }, path)

    expect(config.rate).toBe(0.9)
    expect(config.voice).toBe("Helena")
  })

  test("the file is used when options omit the key", () => {
    const path = tempFile(JSON.stringify({ rate: 2 }))

    expect(loadTtsConfig({}, path).config.rate).toBe(2)
  })

  test("an empty voice and language mean the system defaults", () => {
    const { config, warnings } = loadTtsConfig({}, tempFile(JSON.stringify({ voice: "", language: "" })))

    expect(warnings).toEqual([])
    expect(config.voice).toBeUndefined()
    expect(config.language).toBe(systemLanguage())
    expect(config.languageExplicit).toBe(false)
  })

  test("invalid values warn and fall back", () => {
    const path = tempFile(JSON.stringify({ rate: "fast", engine: "azure", language: "english!", voice: 42 }))
    const { config, warnings } = loadTtsConfig({}, path)

    expect(warnings).toEqual([
      'engine inválido; se usa "google".',
      `rate inválido; se usa ${DEFAULT_RATE}.`,
      `language inválido; se usa ${systemLanguage()}.`,
      "voice inválido; se usa la voz del sistema.",
    ])
    expect(config).toEqual({
      engine: "google",
      rate: DEFAULT_RATE,
      language: systemLanguage(),
      languageExplicit: false,
      voice: undefined,
    })
  })

  test("a rate above the maximum warns and falls back", () => {
    const { config, warnings } = loadTtsConfig({ rate: 4.5 }, tempFile("{}"))

    expect(warnings).toHaveLength(1)
    expect(config.rate).toBe(DEFAULT_RATE)
  })

  test("unknown keys warn once with their names", () => {
    const path = tempFile(JSON.stringify({ rate: 2, speed: 3 }))
    const { config, warnings } = loadTtsConfig({ extra: true }, path)

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("speed")
    expect(warnings[0]).toContain("extra")
    expect(config.rate).toBe(2)
  })
})
