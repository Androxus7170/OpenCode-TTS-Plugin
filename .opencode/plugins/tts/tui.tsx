/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { PowerShellPlayer } from "./src/player.ts"
import { DEFAULT_RATE, MAX_RATE, MIN_RATE } from "./src/rate.ts"
import { createTtsService, type TtsEngine, type TtsNotice, type TtsState } from "./src/service.ts"

function validRate(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= MIN_RATE && value <= MAX_RATE
    ? value
    : undefined
}

function validVoice(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function validLanguage(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value.trim())
    ? value.trim()
    : undefined
}

const label = (state: TtsState) =>
  state === "playing" ? "[ ∥ Pausa ]" : state === "starting" ? "[ … ]" : "[ ▷ Play ]"

export default Plugin.define({
  id: "opencode-plugin-tts.tui",
  setup(context) {
    const notify = (notice: TtsNotice) => context.ui.toast.show(notice)

    let rate = DEFAULT_RATE
    if (context.options.rate !== undefined) {
      const parsed = validRate(context.options.rate)
      if (parsed === undefined) {
        notify({ variant: "warning", message: `rate inválido; se usa ${DEFAULT_RATE}.` })
      } else {
        rate = parsed
      }
    }

    let voice: string | undefined
    if (context.options.voice !== undefined) {
      voice = validVoice(context.options.voice)
      if (voice === undefined && context.options.voice !== "") {
        notify({ variant: "warning", message: "voice inválido; se usa la voz del sistema." })
      }
    }

    const player = new PowerShellPlayer({ voice })

    let engine: TtsEngine = "sapi"
    if (context.options.engine !== undefined) {
      if (context.options.engine === "sapi" || context.options.engine === "google") {
        engine = context.options.engine
      } else {
        notify({ variant: "warning", message: 'engine inválido; se usa "sapi".' })
      }
    }

    // Google only accepts the primary subtag: es works, es-ES and pt-BR return no audio.
    const systemLanguage = Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] || "en"
    let language = systemLanguage
    if (context.options.language !== undefined && context.options.language !== "") {
      const parsed = validLanguage(context.options.language)
      if (parsed === undefined) {
        notify({ variant: "warning", message: `language inválido; se usa ${systemLanguage}.` })
      } else {
        language = parsed.split("-")[0].toLowerCase()
      }
    }

    const service = createTtsService({ player, notify, rate, engine, language })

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
