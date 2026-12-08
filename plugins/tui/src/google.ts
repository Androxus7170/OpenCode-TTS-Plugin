export const GOOGLE_ENDPOINT =
  "https://translate.google.com/_/TranslateWebserverUi/data/batchexecute?rpcids=jQ1olc&hl=en&rt=c"

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const NO_AUDIO = "Google TTS devolvió una respuesta sin audio."

export type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>

export type GoogleSynthesizeOptions = {
  readonly fetch?: GoogleFetch
  readonly language?: string
  readonly timeoutMs?: number
}

/** Requests one MP3 from Google Translate's batchexecute endpoint. */
export async function synthesize(text: string, options: GoogleSynthesizeOptions = {}): Promise<Uint8Array> {
  const { fetch: fetchImpl = fetch, language = "en", timeoutMs = 8000 } = options
  const inner = JSON.stringify([text, language, null])
  const body = new URLSearchParams({
    "f.req": JSON.stringify([[["jQ1olc", inner, null, "generic"]]]),
  }).toString()

  for (let attempt = 0; ; attempt += 1) {
    let response: Response
    try {
      response = await fetchImpl(GOOGLE_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": CHROME_UA,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new Error(`No se pudo contactar con Google TTS: ${error instanceof Error ? error.message : String(error)}`)
    }

    if (response.ok) return extractAudio(await response.text())
    // shortcut: the single retry waits no backoff; add a delay if Google starts limiting harder.
    if (attempt === 0 && (response.status === 429 || response.status >= 500)) continue
    throw new Error(`Google TTS falló con HTTP ${response.status}.`)
  }
}

function extractAudio(payload: string): Uint8Array {
  for (const line of payload.replace(/^\)\]\}'\s*/, "").split("\n")) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("[")) continue

    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      continue
    }

    const row = findRow(parsed)
    if (!row) continue
    if (typeof row[2] !== "string") throw new Error(NO_AUDIO)

    let decoded: unknown
    try {
      decoded = JSON.parse(row[2])
    } catch {
      throw new Error(NO_AUDIO)
    }

    const base64 = Array.isArray(decoded) ? decoded[0] : undefined
    if (typeof base64 !== "string" || !base64) throw new Error(NO_AUDIO)

    const bytes = Buffer.from(base64, "base64")
    if (bytes.length === 0) throw new Error(NO_AUDIO)
    return new Uint8Array(bytes)
  }

  throw new Error(NO_AUDIO)
}

function findRow(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined
  if (value[1] === "jQ1olc") return value
  for (const item of value) {
    const found = findRow(item)
    if (found) return found
  }
  return undefined
}
