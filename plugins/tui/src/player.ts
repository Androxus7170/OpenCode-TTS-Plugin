import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

export type VoiceInfo = { readonly name: string; readonly culture?: string }

export type PlayerOrder =
  | { readonly type: "play"; readonly text: string; readonly rate: number }
  | { readonly type: "play-file"; readonly file: string; readonly rate: number }
  | { readonly type: "preload"; readonly file: string }
  | { readonly type: "pause" }
  | { readonly type: "resume" }
  | { readonly type: "stop" }

type WorkerOrder =
  | { readonly type: "speak"; readonly text: string; readonly rate: number; readonly voice?: string; readonly language?: string }
  | { readonly type: "play"; readonly file: string; readonly rate: number }

type WorkerCommand =
  | { readonly type: "pause" | "resume" | "stop" }
  | { readonly type: "preload"; readonly file: string }

export interface Player {
  /** Speaks the text and resolves once the engine accepted the order. */
  play(text: string, rate: number): Promise<void>
  /** Plays an audio file and resolves once the engine accepted the order. */
  playFile(file: string, rate: number): Promise<void>
  /** Warms the next file in the worker; failures are silent and fall back to opening it on play. */
  preloadFile(file: string): void
  pause(): void
  resume(): void
  stop(): void
  onEnded(listener: () => void): void
  onError(listener: (message: string) => void): void
}

const DEFAULT_SCRIPT = fileURLToPath(new URL("./player.ps1", import.meta.url))
const DEFAULT_START_TIMEOUT_MS = 10_000

type PlayerEvent = {
  readonly type?: string
  readonly id?: number
  readonly message?: string
  readonly voices?: readonly string[]
  readonly details?: readonly VoiceInfo[]
}

/** Older workers only send names; newer ones send `details` with the culture. */
const toVoices = (event: PlayerEvent): readonly VoiceInfo[] =>
  event.details ?? (event.voices ?? []).map((name) => ({ name }))

type PendingStart = {
  readonly resolve: (event: PlayerEvent) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export type PowerShellPlayerOptions = {
  readonly binary?: string
  readonly voice?: string
  readonly language?: string
  readonly scriptPath?: string
  readonly startTimeoutMs?: number
}

/** Owns the persistent PowerShell process and its JSON line protocol. */
export class PowerShellPlayer implements Player {
  readonly #binary: string | undefined
  readonly #voice: string | undefined
  readonly #language: string | undefined
  readonly #scriptPath: string | undefined
  readonly #startTimeoutMs: number
  #process: ChildProcessWithoutNullStreams | undefined

  #nextId = 1
  #pending = new Map<number, PendingStart>()
  #playingId: number | undefined
  #onEnded: (() => void) | undefined
  #onError: ((message: string) => void) | undefined

  constructor(options: PowerShellPlayerOptions = {}) {
    this.#binary = options.binary
    this.#voice = options.voice
    this.#language = options.language
    this.#scriptPath = options.scriptPath
    this.#startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
  }

  get pid(): number | undefined {
    return this.#process?.pid
  }

  async play(text: string, rate: number): Promise<void> {
    return this.#start({ type: "speak", text, rate, voice: this.#voice, language: this.#language })
  }

  async playFile(file: string, rate: number): Promise<void> {
    return this.#start({ type: "play", file, rate })
  }

  preloadFile(file: string) {
    try {
      this.#send({ type: "preload", file })
    } catch {}
  }

  async listVoices(): Promise<readonly VoiceInfo[]> {
    const child = this.#process ?? this.#spawn()
    if (!child.stdin.writable) throw new Error("El proceso de voz no acepta órdenes.")

    const id = this.#nextId++
    const { promise, resolve, reject } = Promise.withResolvers<readonly VoiceInfo[]>()
    const timer = setTimeout(() => {
      this.#shutdown(child, "El proceso de voz no respondió.")
      child.kill()
    }, this.#startTimeoutMs)
    this.#pending.set(id, {
      resolve: (event) => resolve(toVoices(event)),
      reject,
      timer,
    })
    try {
      child.stdin.write(`${JSON.stringify({ id, type: "voices" })}\n`)
    } catch (error) {
      clearTimeout(timer)
      this.#pending.delete(id)
      throw error
    }
    return promise
  }

  async #start(order: WorkerOrder): Promise<void> {
    const child = this.#process ?? this.#spawn()
    if (!child.stdin.writable) throw new Error("El proceso de voz no acepta órdenes.")

    const id = this.#nextId++
    const { promise: started, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(() => {
      this.#shutdown(child, "El proceso de voz no respondió.")
      child.kill()
    }, this.#startTimeoutMs)
    this.#pending.set(id, { resolve: () => resolve(), reject, timer })
    try {
      child.stdin.write(`${JSON.stringify({ id, ...order })}\n`)
    } catch (error) {
      clearTimeout(timer)
      this.#pending.delete(id)
      throw error
    }
    await started
  }

  pause() {
    this.#send({ type: "pause" })
  }

  resume() {
    this.#send({ type: "resume" })
  }

  stop() {
    this.#send({ type: "stop" })
    this.#playingId = undefined
  }

  onEnded(listener: () => void) {
    this.#onEnded = listener
  }

  onError(listener: (message: string) => void) {
    this.#onError = listener
  }

  dispose() {
    const child = this.#process
    this.#process = undefined
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error("El reproductor se cerró."))
    }
    this.#pending.clear()
    if (!child) return
    try {
      child.stdin.write(`${JSON.stringify({ id: this.#nextId++, type: "stop" })}\n`)
      child.stdin.end()
    } catch {}
    child.kill()
  }

  #spawn(): ChildProcessWithoutNullStreams {
    const binary = this.#binary ?? Bun.which("pwsh") ?? Bun.which("powershell.exe")
    if (!binary) throw new Error("No se encontró PowerShell (pwsh ni powershell.exe).")
    const child = spawn(
      binary,
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", this.#scriptPath ?? DEFAULT_SCRIPT],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    )
    this.#process = child
    child.stderr.resume()
    // An in-flight write can emit EPIPE when the worker dies; without a listener Bun kills the host.
    child.stdin.on("error", () => {})
    createInterface({ input: child.stdout }).on("line", (line) => this.#receive(line))
    child.once("exit", () => this.#shutdown(child, "El proceso de voz se cerró inesperadamente."))
    // A spawn that fails asynchronously must reject the order instead of crashing the host.
    child.once("error", (error) => this.#shutdown(child, error.message))
    return child
  }

  #send(order: WorkerCommand) {
    const child = this.#process
    if (!child || !child.stdin.writable) return
    child.stdin.write(`${JSON.stringify({ id: this.#nextId++, ...order })}\n`)
  }

  #receive(line: string) {
    let event: PlayerEvent
    try {
      event = JSON.parse(line) as PlayerEvent
    } catch {
      return
    }

    if (event.type === "voices" && typeof event.id === "number") {
      const pending = this.#pending.get(event.id)
      if (pending) {
        clearTimeout(pending.timer)
        pending.resolve(event)
        this.#pending.delete(event.id)
      }
      return
    }

    if (event.type === "started" && typeof event.id === "number") {
      this.#playingId = event.id
      const pending = this.#pending.get(event.id)
      if (pending) {
        clearTimeout(pending.timer)
        pending.resolve(event)
        this.#pending.delete(event.id)
      }
      return
    }

    if (event.type === "ended") {
      if (this.#playingId === undefined || event.id !== this.#playingId) return
      this.#playingId = undefined
      this.#onEnded?.()
      return
    }

    if (event.type === "error") {
      const message = event.message ?? "Error del reproductor de voz."
      const pending = typeof event.id === "number" ? this.#pending.get(event.id) : undefined
      if (pending) {
        clearTimeout(pending.timer)
        pending.reject(new Error(message))
        this.#pending.delete(event.id as number)
      } else {
        this.#onError?.(message)
      }
    }
  }

  #shutdown(child: ChildProcessWithoutNullStreams, message: string) {
    if (this.#process !== child) return
    this.#process = undefined
    const pending = [...this.#pending.values()]
    this.#pending.clear()
    for (const speak of pending) {
      clearTimeout(speak.timer)
      speak.reject(new Error(message))
    }
    // With a pending order its rejection already warns; otherwise warn once for the lost playback.
    if (pending.length === 0 && this.#playingId !== undefined) this.#onError?.(message)
    this.#playingId = undefined
  }
}
