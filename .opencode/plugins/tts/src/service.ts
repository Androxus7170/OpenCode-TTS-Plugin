import type { Player } from "./player.ts"
import { flattenMarkdown, selectReport, type Message } from "./report.ts"

export type TtsState = "idle" | "playing" | "paused"

export type TtsNotice = {
  readonly variant: "info" | "warning" | "error"
  readonly message: string
}

export type TtsServiceOptions = {
  readonly player: Player
  readonly notify?: (notice: TtsNotice) => void
}

export function createTtsService({ player, notify }: TtsServiceOptions) {
  let report: string | undefined
  let state: TtsState = "idle"

  return {
    update(messages: readonly Message[]) {
      report = selectReport(messages)
    },
    report: () => report,
    state: () => state,
    play() {
      if (state === "playing") return false
      if (state === "paused") {
        player.resume()
        state = "playing"
        return true
      }
      if (report === undefined) return false
      const text = flattenMarkdown(report)
      if (!text) {
        notify?.({ variant: "warning", message: "El informe no tiene texto para leer (solo código)." })
        return false
      }
      player.play(text)
      state = "playing"
      return true
    },
    pause() {
      if (state !== "playing") return false
      player.pause()
      state = "paused"
      return true
    },
    stop() {
      if (state === "idle") return false
      player.stop()
      state = "idle"
      return true
    },
  }
}
