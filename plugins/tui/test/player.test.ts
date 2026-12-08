import { afterEach, describe, expect, test } from "bun:test"
import { rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PowerShellPlayer } from "../src/player.ts"
import { silentWav } from "./silent-wav.ts"

const windows = process.platform === "win32"
const binary = Bun.which("pwsh") ?? Bun.which("powershell.exe")

const wavFiles: string[] = []

afterEach(() => {
  for (const file of wavFiles.splice(0)) rmSync(file, { force: true })
})

function tempWav(): string {
  const file = join(tmpdir(), `opencode-tts-player-${process.pid}-${crypto.randomUUID()}.wav`)
  writeFileSync(file, silentWav(2))
  wavFiles.push(file)
  return file
}

async function waitFor(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (check()) return
    await Bun.sleep(20)
  }
  throw new Error(`condition not met after ${ms} ms`)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe.skipIf(!windows || !binary)("PowerShellPlayer", () => {
  test(
    "a failed spawn rejects the order without an uncaught exception",
    async () => {
      const player = new PowerShellPlayer({ binary: join(tmpdir(), "missing-pwsh-opencode-tts.exe") })
      const errors: string[] = []
      player.onError((message) => errors.push(message))

      const first = await player.play("hola", 0).then(
        () => undefined,
        (error: Error) => error,
      )
      expect(first).toBeInstanceOf(Error)
      expect(errors).toEqual([])

      const second = await player.play("hola", 0).then(
        () => undefined,
        (error: Error) => error,
      )
      expect(second).toBeInstanceOf(Error)
      expect(errors).toEqual([])

      player.dispose()
    },
    { timeout: 20_000 },
  )

  test(
    "a worker that never acknowledges the start times out",
    async () => {
      const player = new PowerShellPlayer({
        scriptPath: join(import.meta.dir, "fixtures", "never-ack.ps1"),
        startTimeoutMs: 100,
      })

      try {
        const playing = player.play("hola", 0)
        const pid = player.pid
        expect(pid).toBeGreaterThan(0)

        const error = await playing.then(
          () => undefined,
          (reason: Error) => reason,
        )
        expect(error?.message).toContain("no respondió")
        expect(player.pid).toBeUndefined()
        await waitFor(() => !alive(pid!))
      } finally {
        player.dispose()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "a killed worker warns once and the next play respawns it",
    async () => {
      const file = tempWav()
      const player = new PowerShellPlayer()
      const errors: string[] = []
      player.onError((message) => errors.push(message))

      await player.playFile(file, 1)
      const first = player.pid
      expect(first).toBeGreaterThan(0)

      process.kill(first!)
      await waitFor(() => errors.length === 1)
      expect(errors).toHaveLength(1)
      expect(player.pid).toBeUndefined()

      await player.playFile(file, 1)
      expect(player.pid).toBeGreaterThan(0)
      expect(player.pid).not.toBe(first)

      player.dispose()
    },
    { timeout: 30_000 },
  )

  test(
    "dispose closes the worker process",
    async () => {
      const file = tempWav()
      const player = new PowerShellPlayer()
      await player.playFile(file, 1)
      const pid = player.pid
      expect(pid).toBeGreaterThan(0)

      player.dispose()

      expect(player.pid).toBeUndefined()
      await waitFor(() => !alive(pid!))
    },
    { timeout: 30_000 },
  )

  test(
    "ignores stale ended events and those arriving after stop",
    async () => {
      const player = new PowerShellPlayer({
        scriptPath: join(import.meta.dir, "fixtures", "event-worker.ps1"),
      })
      let count = 0
      player.onEnded(() => count++)

      try {
        await player.play("uno", 0)
        await Bun.sleep(500)
        expect(count).toBe(1)

        await player.play("dos", 0)
        player.stop()
        await Bun.sleep(500)
        expect(count).toBe(1)
      } finally {
        player.dispose()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "dispose rejects a pending start without an uncaught EPIPE",
    async () => {
      const player = new PowerShellPlayer({
        scriptPath: join(import.meta.dir, "fixtures", "never-ack.ps1"),
      })
      const playing = player.play("hola", 0)
      const pid = player.pid
      expect(pid).toBeGreaterThan(0)

      player.dispose()

      await expect(playing).rejects.toThrow("El reproductor se cerró.")
      expect(player.pid).toBeUndefined()
      await waitFor(() => !alive(pid!))
    },
    { timeout: 20_000 },
  )

  test(
    "lists installed voices with their culture",
    async () => {
      const player = new PowerShellPlayer()
      try {
        const voices = await player.listVoices()
        expect(voices.length).toBeGreaterThan(0)
        expect(voices[0]!.name.length).toBeGreaterThan(0)
        expect(voices.some((voice) => voice.culture)).toBe(true)
      } finally {
        player.dispose()
      }
    },
    { timeout: 20_000 },
  )

  test(
    "rejects a voice that does not exist",
    async () => {
      const player = new PowerShellPlayer({ voice: "opencode-tts-voz-inexistente" })
      try {
        const error = await player.play("hola", 0).then(
          () => undefined,
          (reason: Error) => reason,
        )
        expect(error?.message).toContain("No se encontró una voz que contenga")
      } finally {
        player.dispose()
      }
    },
    { timeout: 20_000 },
  )
})
