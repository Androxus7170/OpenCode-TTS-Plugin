/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSignal } from "solid-js"
import { loadTtsConfig } from "./src/config.ts"
import { PowerShellPlayer } from "./src/player.ts"
import { MAX_PLAYBACK_RATE } from "./src/rate.ts"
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
    if (config.engine === "google" && config.rate > MAX_PLAYBACK_RATE) {
      notify({ variant: "warning", message: `Google limita la velocidad a ${MAX_PLAYBACK_RATE.toFixed(1)}x.` })
    }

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

    const onTurnEnd = (event: { readonly data: { readonly sessionID: string } }) => {
      const sessionID = event.data.sessionID
      // Reads come from the local cache; refresh it before selecting the report.
      void context.data.session.message
        .sync(sessionID)
        .catch(() => {})
        .then(() => service.update(context.data.session.message.list(sessionID)))
        .catch(() => {})
    }
    const stopSucceeded = context.data.on("session.execution.succeeded", onTurnEnd)
    const stopFailed = context.data.on("session.execution.failed", onTurnEnd)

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
            void service.play()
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
            onMouseUp={() => (state() === "playing" ? void service.pause() : void service.play())}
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
