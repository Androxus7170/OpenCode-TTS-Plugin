import { describe, expect, test } from "bun:test"
import { GOOGLE_ENDPOINT, synthesize, type GoogleFetch } from "../src/google.ts"

type Call = { readonly url: string; readonly init: RequestInit }

function fakeFetch(responses: Array<() => Response>) {
  const calls: Call[] = []
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]
    return next()
  }
  return { fetch, calls }
}

function envelope(payload: string | null): string {
  const row = [
    "wrb.fr",
    "jQ1olc",
    payload === null ? null : JSON.stringify([payload]),
    null,
    null,
    null,
    "generic",
  ]
  return `)]}'\n\n123\n${JSON.stringify([row])}\n45\n[["di",1]]\n`
}

const audioResponse = (payload = "AQID") => new Response(envelope(payload), { status: 200 })

describe("synthesize", () => {
  test("sends the batchexecute request and decodes the audio", async () => {
    const { fetch, calls } = fakeFetch([() => audioResponse()])
    const audio = await synthesize("Hola, mundo.", { fetch, language: "es" })

    expect([...audio]).toEqual([1, 2, 3])
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(GOOGLE_ENDPOINT)
    expect(calls[0].init.method).toBe("POST")

    const headers = calls[0].init.headers as Record<string, string>
    expect(headers["Content-Type"]).toContain("application/x-www-form-urlencoded")
    expect(headers["User-Agent"]).toContain("Chrome")

    const form = new URLSearchParams(calls[0].init.body as string)
    const request = JSON.parse(form.get("f.req")!)
    expect(request).toEqual([[["jQ1olc", JSON.stringify(["Hola, mundo.", "es", null]), null, "generic"]]])
  })

  test("an HTTP 200 with a null payload is an error", async () => {
    const { fetch, calls } = fakeFetch([() => audioResponse(null)])
    await expect(synthesize("Hola.", { fetch, language: "es" })).rejects.toThrow("audio")
    expect(calls).toHaveLength(1)
  })

  test("a 429 is retried once", async () => {
    const { fetch, calls } = fakeFetch([() => new Response("", { status: 429 }), () => audioResponse()])
    const audio = await synthesize("Hola.", { fetch, language: "es" })

    expect([...audio]).toEqual([1, 2, 3])
    expect(calls).toHaveLength(2)
  })

  test("a 5xx is retried once", async () => {
    const { fetch, calls } = fakeFetch([() => new Response("", { status: 503 }), () => audioResponse()])
    const audio = await synthesize("Hola.", { fetch, language: "es" })

    expect([...audio]).toEqual([1, 2, 3])
    expect(calls).toHaveLength(2)
  })

  test("a 400 is not retried", async () => {
    const { fetch, calls } = fakeFetch([() => new Response("", { status: 400 })])
    await expect(synthesize("Hola.", { fetch, language: "es" })).rejects.toThrow("400")
    expect(calls).toHaveLength(1)
  })

  test("gives up after the retry", async () => {
    const { fetch, calls } = fakeFetch([() => new Response("", { status: 429 })])
    await expect(synthesize("Hola.", { fetch, language: "es" })).rejects.toThrow("429")
    expect(calls).toHaveLength(2)
  })

  test("aborts the request after the timeout", async () => {
    const fetch: GoogleFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason))
      })
    await expect(synthesize("Hola.", { fetch, language: "es", timeoutMs: 5 })).rejects.toThrow("Google TTS")
  })
})
