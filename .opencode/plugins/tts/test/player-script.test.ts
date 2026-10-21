import { describe, expect, test } from "bun:test"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { rmSync, writeFileSync } from "node:fs"
import { silentWav } from "./silent-wav.ts"

const script = join(import.meta.dir, "..", "src", "player.ps1")
const windows = process.platform === "win32"
const binary = Bun.which("pwsh") ?? Bun.which("powershell.exe")

type PlayerEvent = {
  readonly type: string
  readonly id?: number
  readonly message?: string
  readonly voices?: string[]
  readonly details?: { readonly name: string; readonly culture?: string }[]
}

/** A strict substring shared by two names: the worker must call it ambiguous. */
function ambiguousPattern(names: readonly string[]): string | undefined {
  const lower = names.map((name) => name.toLowerCase())
  for (const name of names) {
    for (let start = 0; start < name.length; start++) {
      for (let end = start + 4; end <= name.length; end++) {
        const pattern = name.slice(start, end)
        const needle = pattern.toLowerCase()
        if (lower.includes(needle)) continue
        if (lower.filter((other) => other.includes(needle)).length > 1) return pattern
      }
    }
  }
  return undefined
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)),
  ])
}

function startWorker() {
  const child = Bun.spawn(
    [binary!, "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true },
  )
  const events: PlayerEvent[] = []
  createInterface({ input: Readable.fromWeb(child.stdout as never) }).on("line", (line) => {
    if (line.trim()) events.push(JSON.parse(line) as PlayerEvent)
  })

  return {
    events,
    async send(order: object) {
      child.stdin.write(`${JSON.stringify(order)}\n`)
      await child.stdin.flush()
    },
    async next(predicate: (event: PlayerEvent) => boolean, ms = 10_000): Promise<PlayerEvent> {
      const deadline = Date.now() + ms
      while (Date.now() < deadline) {
        const index = events.findIndex(predicate)
        if (index >= 0) return events.splice(index, 1)[0]
        await Bun.sleep(10)
      }
      throw new Error("timed out waiting for a player event")
    },
    async close() {
      try {
        child.stdin.end()
      } catch {}
      await Promise.race([child.exited, Bun.sleep(3_000)])
      if (child.exitCode === null) child.kill()
      await child.exited.catch(() => {})
    },
  }
}



describe.skipIf(!windows || !binary)("player.ps1", () => {
  test(
    "lists at least one installed voice",
    async () => {
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "voices" })
        const event = await withTimeout(worker.next((candidate) => candidate.type === "voices"), 15_000)

        expect(event.id).toBe(1)
        expect(Array.isArray(event.voices)).toBe(true)
        expect(event.voices!.length).toBeGreaterThan(0)
        expect(event.voices![0].length).toBeGreaterThan(0)
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "plays a file, pauses, resumes and reports the end",
    async () => {
      const file = join(tmpdir(), `opencode-tts-${process.pid}-${Date.now()}.wav`)
      writeFileSync(file, silentWav(2))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file, rate: 1.5 })
        expect((await worker.next((event) => event.type === "started" && event.id === 1)).id).toBe(1)

        await worker.send({ type: "pause" })
        await Bun.sleep(500)
        expect(worker.events.some((event) => event.type === "ended" && event.id === 1)).toBe(false)

        await worker.send({ type: "resume" })
        expect((await worker.next((event) => event.type === "ended" && event.id === 1)).id).toBe(1)

        await worker.send({ id: 2, type: "play", file, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 2)
        await worker.send({ type: "stop" })
        await Bun.sleep(500)
        expect(worker.events.some((event) => event.type === "ended" && event.id === 2)).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "replays the same file twice at 1.5x",
    async () => {
      const file = join(tmpdir(), `opencode-tts-replay-${process.pid}-${Date.now()}.wav`)
      writeFileSync(file, silentWav(2.2))
      const worker = startWorker()
      try {
        for (const id of [1, 2]) {
          await worker.send({ id, type: "play", file, rate: 1.5 })
          await worker.next((event) => event.type === "started" && event.id === id)
          const started = Date.now()
          await worker.next((event) => event.type === "ended" && event.id === id)
          // 2.2 seconds at 1.5x last ~1.5 s.
          const elapsed = Date.now() - started
          expect(elapsed).toBeGreaterThan(1150)
          expect(elapsed).toBeLessThan(1800)
        }
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "plays a file at 2x",
    async () => {
      const file = join(tmpdir(), `opencode-tts-double-${process.pid}-${Date.now()}.wav`)
      writeFileSync(file, silentWav(2.2))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file, rate: 2 })
        await worker.next((event) => event.type === "started" && event.id === 1)
        const started = Date.now()
        await worker.next((event) => event.type === "ended" && event.id === 1)
        // 2.2 seconds at 2x last ~1.1 s.
        const elapsed = Date.now() - started
        expect(elapsed).toBeGreaterThan(850)
        expect(elapsed).toBeLessThan(1400)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "plays a file at 0.75x",
    async () => {
      const file = join(tmpdir(), `opencode-tts-slow-${process.pid}-${Date.now()}.wav`)
      writeFileSync(file, silentWav(2.2))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file, rate: 0.75 })
        await worker.next((event) => event.type === "started" && event.id === 1)
        const started = Date.now()
        await worker.next((event) => event.type === "ended" && event.id === 1)
        // 2.2 seconds at 0.75x last ~2.9 s.
        const elapsed = Date.now() - started
        expect(elapsed).toBeGreaterThan(2400)
        expect(elapsed).toBeLessThan(3400)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "plays a short file at 2x",
    async () => {
      const file = join(tmpdir(), `opencode-tts-short-${process.pid}-${Date.now()}.wav`)
      writeFileSync(file, silentWav(0.5))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file, rate: 2 })
        await worker.next((event) => event.type === "started" && event.id === 1)
        const started = Date.now()
        await worker.next((event) => event.type === "ended" && event.id === 1)
        // Short fragments play at 1x, so 0.5 s lasts ~0.5 s; the 2x correction cuts it to ~0.25 s.
        expect(Date.now() - started).toBeGreaterThan(350)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 20_000 },
  )

  test(
    "recovers after stopping a paused speech",
    async () => {
      const worker = startWorker()
      try {
        const long = "Esto es una prueba de la lectura en voz alta. ".repeat(40)
        await worker.send({ id: 1, type: "speak", text: long, rate: 1, mute: true })
        await worker.next((event) => event.type === "started" && event.id === 1)
        await Bun.sleep(100)
        await worker.send({ type: "pause" })
        await Bun.sleep(100)
        await worker.send({ type: "stop" })

        await worker.send({ id: 2, type: "speak", text: "Fin de la prueba.", rate: 1, mute: true })
        await worker.next((event) => event.type === "started" && event.id === 2, 5_000)
        await worker.next((event) => event.type === "ended" && event.id === 2, 5_000)
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "reports an error for an unplayable file and keeps serving",
    async () => {
      const file = join(tmpdir(), `opencode-tts-corrupt-${process.pid}-${Date.now()}.mp3`)
      writeFileSync(file, Buffer.alloc(2048, 0x41))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file, rate: 1 })
        await worker.next((event) => event.type === "error" && event.id === 1, 5_000)

        await worker.send({ id: 2, type: "voices" })
        await worker.next((event) => event.type === "voices" && event.id === 2, 5_000)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 20_000 },
  )

  test(
    "selects an installed voice by exact name and by language",
    async () => {
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "voices" })
        const listed = await worker.next((event) => event.type === "voices")
        const details = listed.details ?? []
        const name = details[0]?.name ?? listed.voices?.[0]
        if (!name) throw new Error("the worker listed no voices")

        await worker.send({ id: 2, type: "speak", text: "Prueba de voz exacta.", rate: 0, voice: name.toUpperCase(), mute: true })
        await worker.next((event) => event.type === "started" && event.id === 2, 5_000)

        const language = details[0]?.culture
        if (!language) throw new Error("the worker listed no culture for its first voice")
        await worker.send({ id: 3, type: "speak", text: "Prueba de idioma.", rate: 0, language, mute: true })
        await worker.next((event) => event.type === "started" && event.id === 3, 5_000)
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "reports an unknown language",
    async () => {
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "speak", text: "Prueba.", rate: 0, language: "zz", mute: true })
        const event = await worker.next((candidate) => candidate.type === "error" && candidate.id === 1, 10_000)
        expect(event.message).toContain("No hay voz para el idioma")
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )


  test(
    "reports an unknown voice",
    async () => {
      const worker = startWorker()
      try {
        await worker.send({
          id: 1,
          type: "speak",
          text: "Prueba.",
          rate: 0,
          voice: "opencode-tts-voz-inexistente",
          mute: true,
        })
        const event = await worker.next((candidate) => candidate.type === "error" && candidate.id === 1, 10_000)
        expect(event.message).toContain("No se encontró una voz que contenga")
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "reports an ambiguous voice with its candidates",
    async () => {
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "voices" })
        const listed = await worker.next((event) => event.type === "voices")
        const names = listed.details?.map((voice) => voice.name) ?? listed.voices ?? []
        const pattern = ambiguousPattern(names)
        // A machine with a single voice cannot produce this error.
        if (pattern === undefined) return

        await worker.send({ id: 2, type: "speak", text: "Prueba.", rate: 0, voice: pattern, mute: true })
        const event = await worker.next((candidate) => candidate.type === "error" && candidate.id === 2, 10_000)
        expect(event.message).toContain("Voz ambigua")
        expect(event.message).toContain("Candidatas:")
      } finally {
        await worker.close()
      }
    },
    { timeout: 20_000 },
  )
})
