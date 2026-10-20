import type { Player } from "./player.ts"
import { toSpeechRate, DEFAULT_RATE } from "./rate.ts"
import { flattenMarkdown, selectReport, type Message } from "./report.ts"

export type TtsState = "idle" | "starting" | "playing" | "paused"

export type TtsNotice = {
  readonly variant: "info" | "warning" | "error"
  readonly message: string
}

export type TtsServiceOptions = {
  readonly player: Player
  readonly notify?: (notice: TtsNotice) => void
  readonly rate?: number
}

export function createTtsService({ player, notify, rate = DEFAULT_RATE }: TtsServiceOptions) {
  const engineRate = toSpeechRate(rate)
  let report: string | undefined
  let state: TtsState = "idle"
  let generation = 0
  const listeners = new Set<(state: TtsState) => void>()

  const setState = (next: TtsState) => {
    if (state === next) return
    state = next
    for (const listener of listeners) listener(next)
  }

  const fail = (message: string) => {
    generation += 1
    setState("idle")
    notify?.({ variant: "error", message })
  }

  player.onEnded(() => {
    generation += 1
    setState("idle")
  })
  player.onError(fail)

  return {
    update(messages: readonly Message[]) {
      report = selectReport(messages)
    },
    report: () => report,
    state: () => state,
    subscribe(listener: (state: TtsState) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async play() {
      if (state === "playing" || state === "starting") return false
      if (state === "paused") {
        player.resume()
        setState("playing")
        return true
      }
      if (report === undefined) return false
      const text = flattenMarkdown(report)
      if (!text) {
        notify?.({ variant: "warning", message: "El informe no tiene texto para leer (solo código)." })
        return false
      }
      const token = (generation += 1)
      setState("starting")
      try {
        await player.play(text, engineRate)
        if (token !== generation) return false
        setState("playing")
        return true
      } catch (error) {
        if (token !== generation) return false
        setState("idle")
        notify?.({ variant: "error", message: error instanceof Error ? error.message : String(error) })
        return false
      }
    },
    pause() {
      if (state !== "playing") return false
      player.pause()
      setState("paused")
      return true
    },
    stop() {
      if (state === "idle") return false
      generation += 1
      player.stop()
      setState("idle")
      return true
    },
  }
}
