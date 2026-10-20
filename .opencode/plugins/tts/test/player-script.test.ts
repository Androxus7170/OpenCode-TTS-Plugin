import { describe, expect, test } from "bun:test"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { join } from "node:path"

const script = join(import.meta.dir, "..", "src", "player.ps1")
const windows = process.platform === "win32"
const binary = Bun.which("pwsh") ?? Bun.which("powershell.exe")

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)),
  ])
}

describe.skipIf(!windows || !binary)("player.ps1", () => {
  test(
    "lists at least one installed voice",
    async () => {
      const child = Bun.spawn(
        [binary!, "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script],
        { stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true },
      )
      const lines = createInterface({ input: Readable.fromWeb(child.stdout as never) })
      const events = (async () => {
        for await (const line of lines) {
          if (line.trim()) return JSON.parse(line) as { type: string; id: number; voices?: string[] }
        }
        throw new Error("the player closed stdout without answering")
      })()

      try {
        child.stdin.write(`${JSON.stringify({ id: 1, type: "voices" })}\n`)
        await child.stdin.flush()

        const event = await withTimeout(events, 15_000)
        expect(event.type).toBe("voices")
        expect(event.id).toBe(1)
        expect(Array.isArray(event.voices)).toBe(true)
        expect(event.voices!.length).toBeGreaterThan(0)
        expect(event.voices![0].length).toBeGreaterThan(0)

        child.stdin.end()
        expect(await withTimeout(child.exited, 5_000)).toBe(0)
      } finally {
        child.kill()
        await child.exited
      }
    },
    { timeout: 20_000 },
  )
})
