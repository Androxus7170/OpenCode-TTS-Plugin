import { describe, expect, test } from "bun:test"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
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

/** Holds the file open with no sharing until the child exits, so MediaPlayer.Open cannot read it. */
function holdLock(file: string) {
  const command =
    "$lock = [IO.File]::Open($env:OPENCODE_TTS_LOCK,'Open','ReadWrite','None'); [Console]::Out.WriteLine('locked'); [Console]::Out.Flush(); Start-Sleep -Milliseconds 2500; $lock.Dispose()"
  const child = Bun.spawn([binary!, "-NoProfile", "-NonInteractive", "-Command", command], {
    env: { ...process.env, OPENCODE_TTS_LOCK: file },
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  })
  const locked = new Promise<void>((resolve) => {
    createInterface({ input: Readable.fromWeb(child.stdout as never) }).on("line", (line) => {
      if (line.trim() === "locked") resolve()
    })
  })
  return {
    locked,
    exited: child.exited,
    kill() {
      if (child.exitCode === null) child.kill()
    },
  }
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
    "starts a preloaded file without waiting for its duration",
    async () => {
      const tag = `${process.pid}-${Date.now()}`
      const fileA = join(tmpdir(), `opencode-tts-preload-a-${tag}.wav`)
      const fileB = join(tmpdir(), `opencode-tts-preload-b-${tag}.wav`)
      writeFileSync(fileA, silentWav(2.2))
      writeFileSync(fileB, silentWav(2.2))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file: fileA, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 1)
        await worker.send({ type: "preload", file: fileB })
        await Bun.sleep(500)

        const requested = Date.now()
        await worker.send({ id: 2, type: "play", file: fileB, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 2)
        // Opening the file and learning its duration takes ~300 ms; the swap must skip that.
        expect(Date.now() - requested).toBeLessThan(500)

        // The swapped player must still play the whole 2.2 s file from the start.
        await worker.next((event) => event.type === "ended" && event.id === 2)
        expect(Date.now() - requested).toBeGreaterThan(2000)
      } finally {
        await worker.close()
        rmSync(fileA, { force: true })
        rmSync(fileB, { force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "ignores a preload of a missing file",
    async () => {
      const file = join(tmpdir(), `opencode-tts-preload-missing-${process.pid}-${Date.now()}.wav`)
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "preload", file })
        await Bun.sleep(300)
        expect(worker.events).toEqual([])

        writeFileSync(file, silentWav(1))
        await worker.send({ id: 2, type: "play", file, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 2)
        await worker.next((event) => event.type === "ended" && event.id === 2)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(file, { force: true })
      }
    },
    { timeout: 20_000 },
  )

  test(
    "reopens a preload whose open failed while the file was locked",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), `opencode-tts-locked-${process.pid}-`))
      const file = join(dir, "audio.wav")
      writeFileSync(file, silentWav(2.2))
      const worker = startWorker()
      let lock: ReturnType<typeof holdLock> | undefined
      try {
        // Wait for the worker before locking: a slow cold start must not outlive the lock.
        await worker.send({ id: 98, type: "voices" })
        await worker.next((event) => event.type === "voices" && event.id === 98, 10_000)

        lock = holdLock(file)
        await withTimeout(lock.locked, 10_000)

        // The preload fails asynchronously while the file is locked; voices is a barrier because orders run in order.
        await worker.send({ type: "preload", file })
        await worker.send({ id: 99, type: "voices" })
        await worker.next((event) => event.type === "voices" && event.id === 99, 10_000)
        await withTimeout(lock.exited, 10_000)

        await worker.send({ id: 1, type: "play", file, rate: 2 })
        await worker.next((event) => event.type === "started" && event.id === 1, 5_000)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        if (lock) {
          lock.kill()
          await lock.exited.catch(() => {})
        }
        rmSync(dir, { recursive: true, force: true })
      }
    },
    { timeout: 30_000 },
  )

  test(
    "closes an open preload on stop and keeps serving",
    async () => {
      const tag = `${process.pid}-${Date.now()}`
      const fileA = join(tmpdir(), `opencode-tts-preload-stop-a-${tag}.wav`)
      const fileB = join(tmpdir(), `opencode-tts-preload-stop-b-${tag}.wav`)
      writeFileSync(fileA, silentWav(2.2))
      writeFileSync(fileB, silentWav(2.2))
      const worker = startWorker()
      try {
        await worker.send({ id: 1, type: "play", file: fileA, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 1)
        await worker.send({ type: "preload", file: fileB })
        await Bun.sleep(300)

        await worker.send({ type: "stop" })
        await Bun.sleep(300)
        expect(worker.events.some((event) => event.type === "ended" || event.type === "error")).toBe(false)

        await worker.send({ id: 2, type: "play", file: fileB, rate: 1 })
        await worker.next((event) => event.type === "started" && event.id === 2)
        await worker.next((event) => event.type === "ended" && event.id === 2)
        expect(worker.events.some((event) => event.type === "error")).toBe(false)
      } finally {
        await worker.close()
        rmSync(fileA, { force: true })
        rmSync(fileB, { force: true })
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
