/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSignal } from "solid-js"
import { loadTtsConfig } from "./src/config.ts"
import { PowerShellPlayer } from "./src/player.ts"
import { createTtsService, type TtsNotice, type TtsState } from "./src/service.ts"

const label = (state: TtsState) =>
  state === "playing" ? "[ ∥ Pausa ]" : state === "starting" ? "[ … ]" : "[ ▷ Play ]"

export default Plugin.define({
  id: "opencode-tts-plugin.tui",
  setup(context) {
    const notify = (notice: TtsNotice) => context.ui.toast.show(notice)

    const loaded = loadTtsConfig(context.options)
    for (const message of loaded.warnings) notify({ variant: "warning", message })
    const config = loaded.config

    const player = new PowerShellPlayer({
      voice: config.voice,
      language: config.languageExplicit ? config.language : undefined,
    })
    const service = createTtsService({
      player,
      notify,
      rate: config.rate,
      engine: config.engine,
      language: config.language,
    })

    const refreshes = new Map<string, Promise<boolean>>()
    // A session whose last refresh failed may still hold a stale report.
    const failed = new Set<string>()
    const revisions = new Map<string, number>()
    const applied = new Map<string, number>()

    const refresh = (sessionID: string) => {
      const revision = (revisions.get(sessionID) ?? 0) + 1
      revisions.set(sessionID, revision)

      const promise: Promise<boolean> = Promise.resolve()
        .then(() => context.data.session.message.sync(sessionID))
        .then(() => {
          // Only the newest successful refresh may write.
          if (revision <= (applied.get(sessionID) ?? 0)) return true
          service.update(sessionID, context.data.session.message.list(sessionID))
          applied.set(sessionID, revision)
          failed.delete(sessionID)
          return true
        })
        .catch(() => {
          failed.add(sessionID)
          return false
        })
        .finally(() => {
          if (refreshes.get(sessionID) === promise) refreshes.delete(sessionID)
        })

      refreshes.set(sessionID, promise)
      return promise
    }

    const refreshSession = (event: { readonly data: { readonly sessionID: string } }) => {
      void refresh(event.data.sessionID)
    }
    const stopSucceeded = context.data.on("session.execution.succeeded", refreshSession)
    const stopFailed = context.data.on("session.execution.failed", refreshSession)

    const activeSessionID = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }

    const playActive = async () => {
      const sessionID = activeSessionID()
      if (sessionID === undefined) return

      let pending = refreshes.get(sessionID)
      while (pending) {
        await pending
        pending = refreshes.get(sessionID)
      }

      if (service.report(sessionID) === undefined || failed.has(sessionID)) {
        const synced = await refresh(sessionID)
        if (!synced) {
          notify({ variant: "error", message: "No se pudo sincronizar el informe del turno." })
          return
        }
      }

      await service.play(sessionID)
    }

    const listVoices = async () => {
      try {
        const voices = await player.listVoices()
        if (voices.length === 0) {
          notify({ variant: "warning", message: "No hay voces SAPI instaladas." })
          return
        }
        const path = join(tmpdir(), "opencode-tts-voices.txt")
        const lines = voices.map((voice) => (voice.culture ? `${voice.name} — ${voice.culture}` : voice.name))
        writeFileSync(path, `${lines.join("\n")}\n`)
        context.ui.toast.show({ variant: "info", message: `${voices.length} voces en ${path}` })
      } catch (error) {
        notify({ variant: "error", message: error instanceof Error ? error.message : String(error) })
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "tts.play",
          title: "TTS: leer el informe",
          slash: { name: "tts-play" },
          run: () => {
            void playActive()
          },
        },
        {
          id: "tts.pause",
          title: "TTS: pausar la lectura",
          slash: { name: "tts-pause" },
          run: () => {
            service.pause()
          },
        },
        {
          id: "tts.stop",
          title: "TTS: detener la lectura",
          slash: { name: "tts-stop" },
          run: () => {
            service.stop()
          },
        },
        {
          id: "tts.voices",
          title: "TTS: listar voces instaladas",
          slash: { name: "tts-voices" },
          run: () => {
            void listVoices()
          },
        },
      ],
    }))

    const [state, setState] = createSignal(service.state())
    const offState = service.subscribe(setState)
    const [playHovered, setPlayHovered] = createSignal(false)
    const [stopHovered, setStopHovered] = createSignal(false)
    // primary.base/hovered resolve to text.base; selected is the visible accent.
    const accent = () => context.theme.text.action.primary.selected
    const offSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <box flexDirection="row" gap={2}>
          <text
            fg={playHovered() ? accent() : context.theme.text.base}
            onMouseUp={() => (state() === "playing" ? void service.pause() : void playActive())}
            onMouseOver={() => setPlayHovered(true)}
            onMouseOut={() => setPlayHovered(false)}
          >
            {label(state())}
          </text>
          <text
            fg={state() === "idle" ? context.theme.text.muted : stopHovered() ? accent() : context.theme.text.base}
            onMouseUp={() => service.stop()}
            onMouseOver={() => setStopHovered(true)}
            onMouseOut={() => setStopHovered(false)}
          >
            [ ■ Stop ]
          </text>
        </box>
      ),
    })

    return () => {
      offSlot()
      offState()
      stopSucceeded()
      stopFailed()
      service.dispose()
      player.dispose()
    }
  },
})
