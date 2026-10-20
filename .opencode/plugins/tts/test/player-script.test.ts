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

type PlayerEvent = { readonly type: string; readonly id?: number; readonly voices?: string[] }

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
})
