import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PowerShellPlayer } from "../src/player.ts"
import { createTtsService } from "../src/service.ts"
import { silentWav } from "./silent-wav.ts"

const windows = process.platform === "win32"
const binary = Bun.which("pwsh") ?? Bun.which("powershell.exe")

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function waitFor(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (check()) return
    await Bun.sleep(20)
  }
  throw new Error(`condition not met after ${ms} ms`)
}

describe.skipIf(!windows || !binary)("worker crash", () => {
  test(
    "a killed worker warns once, goes idle and the next play respawns it",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "opencode-tts-crash-"))
      tempDirs.push(dir)
      const player = new PowerShellPlayer()
      const notices: string[] = []
      const service = createTtsService({
        player,
        notify: (notice) => notices.push(notice.message),
        engine: "google",
        language: "es",
        tempDir: dir,
        synthesize: async () => silentWav(1),
      })

      try {
        service.update("ses_crash", [
          { type: "user" },
          { type: "assistant", content: [{ type: "text", text: "Hola." }] },
        ])
        expect(await service.play("ses_crash")).toBe(true)
        const first = player.pid
        expect(first).toBeGreaterThan(0)

        process.kill(first!)
        await waitFor(() => service.state() === "idle")
        expect(notices).toHaveLength(1)

        expect(await service.play("ses_crash")).toBe(true)
        expect(service.state()).toBe("playing")
        expect(player.pid).toBeGreaterThan(0)
        expect(player.pid).not.toBe(first)

        service.stop()
      } finally {
        service.dispose()
        player.dispose()
      }
    },
    { timeout: 30_000 },
  )
})
