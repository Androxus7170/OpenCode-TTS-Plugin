import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { splitFragments } from "./fragments.ts"
import { synthesize as synthesizeGoogle } from "./google.ts"
import type { Player } from "./player.ts"
import { DEFAULT_RATE, toPlaybackRate, toSpeechRate } from "./rate.ts"
import { flattenMarkdown, selectReport, type Message } from "./report.ts"

export type TtsState = "idle" | "starting" | "playing" | "paused"

export type TtsEngine = "sapi" | "google"

export type TtsNotice = {
  readonly variant: "warning" | "error"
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
  readonly startingNoticeMs?: number
}

type GoogleSession = {
  readonly token: number
  readonly fragments: readonly string[]
  readonly dir: string
  index: number
  next?: Promise<string | undefined>
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createTtsService({
  player,
  notify,
  rate = DEFAULT_RATE,
  engine = "google",
  language,
  synthesize = (text) => synthesizeGoogle(text, { language }),
  tempDir = join(tmpdir(), "opencode-tts"),
  startingNoticeMs = 2000,
}: TtsServiceOptions) {
  const engineRate = toSpeechRate(rate)
  const playbackRate = toPlaybackRate(rate)
  const reports = new Map<string, string | undefined>()
  let playbackSessionID: string | undefined
  let state: TtsState = "idle"
  let generation = 0
  let session: GoogleSession | undefined
  let startingTimer: ReturnType<typeof setTimeout> | undefined

  // Windows may still hold the last fragment open; cleanup must never break a state change.
  const clean = (current: GoogleSession, attempt = 0) => {
    try {
      rmSync(current.dir, { recursive: true, force: true })
    } catch {
      // The worker closes its handles when it processes 'stop' (20 ms poll, up to ~2 s inside the play block): retry without blocking the TUI.
      const delay = [50, 100, 200, 400, 800, 1600][attempt]
      if (delay !== undefined) setTimeout(() => clean(current, attempt + 1), delay)
    }
  }

  const listeners = new Set<(state: TtsState) => void>()

  const setState = (next: TtsState) => {
    if (state === next) return
    state = next
    clearTimeout(startingTimer)
    startingTimer = undefined
    if (next === "starting") {
      startingTimer = setTimeout(() => {
        startingTimer = undefined
        if (state === "starting") {
          notify?.({ variant: "warning", message: "La reproducción tarda más de lo esperado en empezar." })
        }
      }, startingNoticeMs)
    }
    for (const listener of listeners) listener(next)
  }

  const resetPlayback = () => {
    generation += 1
    playbackSessionID = undefined
    const current = session
    session = undefined
    player.stop()
    if (current) clean(current)
    setState("idle")
  }

  const fail = (message: string) => {
    resetPlayback()
    notify?.({ variant: "error", message })
  }

  const finish = (current: GoogleSession) => {
    if (session !== current) return
    session = undefined
    playbackSessionID = undefined
    generation += 1
    setState("idle")
    clean(current)
  }

  const load = async (current: GoogleSession, index: number): Promise<string | undefined> => {
    const audio = await synthesize(current.fragments[index])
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
    if (index >= current.fragments.length) return
    current.next = load(current, index)
      .then((file) => {
        // A preload is an optimization: its failure must not end the session.
        if (file !== undefined && current.token === generation) {
          try {
            player.preloadFile(file)
          } catch {}
        }
        return file
      })
      .catch((error: unknown) => {
        if (current.token === generation) fail(errorMessage(error))
        return undefined
      })
  }

  const advance = async (current: GoogleSession) => {
    if (current.token !== generation) return
    current.index += 1
    if (current.index >= current.fragments.length) {
      finish(current)
      return
    }

    const pending = current.next
    current.next = undefined
    const file = await pending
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
    const fragments = splitFragments(text)
    if (fragments.length === 0) return false

    const token = (generation += 1)
    setState("starting")
    const current: GoogleSession = {
      token,
      fragments,
      dir: join(tempDir, `session-${process.pid}-${token}-${randomUUID()}`),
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
    playbackSessionID = undefined
    setState("idle")
  })
  player.onError(fail)

  const stop = () => {
    if (state === "idle") return false
    resetPlayback()
    return true
  }

  return {
    update(sessionID: string, messages: readonly Message[]) {
      const report = selectReport(messages)
      if (report === undefined) reports.delete(sessionID)
      else reports.set(sessionID, report)
      if (state === "paused" && playbackSessionID === sessionID) resetPlayback()
    },
    report: (sessionID: string) => reports.get(sessionID),
    state: () => state,
    subscribe(listener: (state: TtsState) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async play(sessionID: string) {
      if (state === "playing" || state === "starting") return false
      if (state === "paused" && playbackSessionID === sessionID) {
        player.resume()
        setState("playing")
        return true
      }
      const report = reports.get(sessionID)
      if (report === undefined) return false
      const text = flattenMarkdown(report)
      if (!text) {
        notify?.({ variant: "warning", message: "El informe no tiene texto para leer (solo código)." })
        return false
      }
      if (state === "paused") resetPlayback()
      playbackSessionID = sessionID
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
        fail(errorMessage(error))
        return false
      }
    },
    pause() {
      if (state !== "playing") return false
      player.pause()
      setState("paused")
      return true
    },
    stop,
    dispose() {
      clearTimeout(startingTimer)
      startingTimer = undefined
      if (state === "idle" && session === undefined) return
      resetPlayback()
    },
  }
}
