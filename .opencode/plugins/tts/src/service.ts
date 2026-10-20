import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chunkText } from "./chunk.ts"
import { synthesize as synthesizeGoogle } from "./google.ts"
import type { Player } from "./player.ts"
import { DEFAULT_RATE, toPlaybackRate, toSpeechRate } from "./rate.ts"
import { flattenMarkdown, selectReport, type Message } from "./report.ts"

export type TtsState = "idle" | "starting" | "playing" | "paused"

export type TtsEngine = "sapi" | "google"

export type TtsNotice = {
  readonly variant: "info" | "warning" | "error"
  readonly message: string
}

export type TtsServiceOptions = {
  readonly player: Player
  readonly notify?: (notice: TtsNotice) => void
  readonly rate?: number
  readonly engine?: TtsEngine
  readonly language?: string
  readonly synthesize?: (text: string) => Promise<Uint8Array>
  readonly tempDir?: string
}

type GoogleSession = {
  readonly token: number
  readonly chunks: readonly string[]
  readonly dir: string
  index: number
  next?: Promise<string | undefined>
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createTtsService({
  player,
  notify,
  rate = DEFAULT_RATE,
  engine = "sapi",
  language,
  synthesize = (text) => synthesizeGoogle(text, { language }),
  tempDir = join(tmpdir(), "opencode-tts"),
}: TtsServiceOptions) {
  const engineRate = toSpeechRate(rate)
  const playbackRate = toPlaybackRate(rate)
  let report: string | undefined
  let state: TtsState = "idle"
  let generation = 0
  let session: GoogleSession | undefined

  // Windows may still hold the last fragment open; cleanup must never break a state change.
  const clean = (current: GoogleSession) => {
    try {
      rmSync(current.dir, { recursive: true, force: true })
    } catch {}
  }

  const listeners = new Set<(state: TtsState) => void>()

  const setState = (next: TtsState) => {
    if (state === next) return
    state = next
    for (const listener of listeners) listener(next)
  }

  const fail = (message: string) => {
    generation += 1
    setState("idle")
    const current = session
    session = undefined
    player.stop()
    if (current) clean(current)
    notify?.({ variant: "error", message })
  }

  const finish = (current: GoogleSession) => {
    if (session !== current) return
    session = undefined
    generation += 1
    setState("idle")
    clean(current)
  }

  const load = async (current: GoogleSession, index: number): Promise<string | undefined> => {
    const audio = await synthesize(current.chunks[index])
    if (current.token !== generation) return undefined
    mkdirSync(current.dir, { recursive: true })
    const file = join(current.dir, `${index}.mp3`)
    writeFileSync(file, audio)
    // A stop may have cleaned the session while the request was in flight.
    if (current.token !== generation) {
      clean(current)
      return undefined
    }
    return file
  }

  const prefetch = (current: GoogleSession, index: number) => {
    if (index >= current.chunks.length) return
    current.next = load(current, index).catch((error: unknown) => {
      if (current.token === generation) fail(errorMessage(error))
      return undefined
    })
  }

  const advance = async (current: GoogleSession) => {
    if (current.token !== generation) return
    current.index += 1
    if (current.index >= current.chunks.length) {
      finish(current)
      return
    }

    const pending = current.next
    current.next = undefined
    let file: string | undefined
    try {
      file = await pending
    } catch {
      return
    }
    if (current.token !== generation || file === undefined) return

    try {
      await player.playFile(file, playbackRate)
    } catch (error) {
      if (current.token === generation) fail(errorMessage(error))
      return
    }
    if (current.token !== generation) return
    // Pause pressed while the next fragment was being prepared.
    if (state === "paused") player.pause()
    prefetch(current, current.index + 1)
  }

  const playGoogle = async (text: string): Promise<boolean> => {
    const chunks = chunkText(text)
    if (chunks.length === 0) return false

    const token = (generation += 1)
    setState("starting")
    const current: GoogleSession = {
      token,
      chunks,
      dir: join(tempDir, `session-${process.pid}-${token}`),
      index: 0,
    }
    session = current

    try {
      const file = await load(current, 0)
      if (token !== generation || file === undefined) return false
      await player.playFile(file, playbackRate)
    } catch (error) {
      if (token !== generation) return false
      fail(errorMessage(error))
      return false
    }
    if (token !== generation) return false

    setState("playing")
    prefetch(current, 1)
    return true
  }

  player.onEnded(() => {
    if (session) {
      void advance(session)
      return
    }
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
      if (engine === "google") return playGoogle(text)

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
        notify?.({ variant: "error", message: errorMessage(error) })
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
      const current = session
      session = undefined
      player.stop()
      if (current) clean(current)
      setState("idle")
      return true
    },
    dispose() {
      if (state === "idle" && session === undefined) return
      generation += 1
      const current = session
      session = undefined
      player.stop()
      if (current) clean(current)
      setState("idle")
    },
  }
}
