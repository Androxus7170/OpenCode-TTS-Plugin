import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { DEFAULT_RATE, MAX_RATE, MIN_RATE } from "./rate.ts"
import type { TtsEngine } from "./service.ts"

export type TtsConfig = {
  readonly engine: TtsEngine
  readonly rate: number
  readonly language: string
  readonly languageExplicit: boolean
  readonly voice: string | undefined
}

export type LoadedTtsConfig = {
  readonly config: TtsConfig
  readonly warnings: readonly string[]
  readonly path: string
  readonly found: boolean
}

const KEYS = new Set(["engine", "rate", "language", "voice"])
const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Primary subtag only: Google rejects `es-ES` and `pt-BR`. */
const systemLanguage = () => Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] || "en"

export function defaultConfigPath(): string {
  return join(homedir(), ".config", "opencode", "opencode-tts.json")
}

export function projectConfigPath(): string {
  return join(process.cwd(), ".opencode", "opencode-tts.json")
}

/** A project file wins over the global one; there is no per-key merge across files. */
export function resolveConfigPath(): string {
  const project = projectConfigPath()
  return existsSync(project) ? project : defaultConfigPath()
}

export function validRate(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= MIN_RATE && value <= MAX_RATE
    ? value
    : undefined
}

export function validVoice(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed === "" ? undefined : trimmed
}

export function validLanguage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return LANGUAGE.test(trimmed) ? trimmed.split("-")[0].toLowerCase() : undefined
}

export function loadTtsConfig(
  options: Readonly<Record<string, unknown>>,
  path: string = resolveConfigPath(),
): LoadedTtsConfig {
  const warnings: string[] = []
  const fallbackLanguage = systemLanguage()
  let found = false
  let file: Record<string, unknown> = {}

  try {
    const raw = readFileSync(path)
    found = true
    const text = (raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le", 2) : raw.toString("utf8"))
      .replace(/^\uFEFF/, "")
      .trim()
    // An empty or BOM-only file is how the README tells people to start, so it is not an error.
    if (text !== "") {
      try {
        const parsed: unknown = JSON.parse(text)
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          file = parsed as Record<string, unknown>
        } else {
          warnings.push(`La configuración de ${path} debe ser un objeto JSON; se ignoran sus valores.`)
        }
      } catch (error) {
        warnings.push(`JSON inválido en ${path}: ${errorMessage(error)}`)
      }
    }
  } catch (error) {
    // A missing file is the normal case; any other read failure still deserves a notice.
    if ((error as { code?: string }).code !== "ENOENT") {
      found = true
      warnings.push(`No se pudo leer ${path}: ${errorMessage(error)}`)
    }
  }

  const unknown = [...new Set([...Object.keys(file), ...Object.keys(options)])].filter((key) => !KEYS.has(key))
  if (unknown.length > 0) {
    warnings.push(`Claves desconocidas en la configuración: ${unknown.join(", ")}.`)
  }

  // Precedence per key: opencode options > file > defaults.
  const pick = (key: string): unknown => {
    if (Object.hasOwn(options, key) && options[key] !== undefined) return options[key]
    if (Object.hasOwn(file, key) && file[key] !== undefined) return file[key]
    return undefined
  }

  let engine: TtsEngine = "google"
  const engineValue = pick("engine")
  if (engineValue !== undefined) {
    if (engineValue === "sapi" || engineValue === "google") {
      engine = engineValue
    } else {
      warnings.push('engine inválido; se usa "google".')
    }
  }

  let rate = DEFAULT_RATE
  const rateValue = pick("rate")
  if (rateValue !== undefined) {
    const parsed = validRate(rateValue)
    if (parsed === undefined) {
      warnings.push(`rate inválido; se usa ${DEFAULT_RATE}.`)
    } else {
      rate = parsed
    }
  }

  let language = fallbackLanguage
  let languageExplicit = false
  const languageValue = pick("language")
  if (languageValue !== undefined) {
    if (typeof languageValue === "string" && languageValue.trim() === "") {
      // Empty means "use the system language", not an error.
    } else {
      const parsed = validLanguage(languageValue)
      if (parsed === undefined) {
        warnings.push(`language inválido; se usa ${fallbackLanguage}.`)
      } else {
        language = parsed
        languageExplicit = true
      }
    }
  }

  let voice: string | undefined
  const voiceValue = pick("voice")
  if (voiceValue !== undefined && typeof voiceValue !== "string") {
    warnings.push("voice inválido; se usa la voz del sistema.")
  } else if (typeof voiceValue === "string") {
    voice = validVoice(voiceValue)
  }

  return {
    config: { engine, rate, language, languageExplicit, voice },
    warnings,
    path,
    found,
  }
}
