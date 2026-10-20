import { Plugin } from "@opencode/plugin/tui"
import { PreviewPlayer } from "./src/player.ts"
import { createTtsService } from "./src/service.ts"

export default Plugin.define({
  id: "opencode-plugin-tts.tui",
  setup(context) {
    const service = createTtsService({
      player: new PreviewPlayer((text) =>
        context.ui.toast.show({ title: "TTS", message: text, variant: "info" }),
      ),
      notify: (notice) => context.ui.toast.show(notice),
    })

    const onTurnEnd = (event: { readonly data: { readonly sessionID: string } }) => {
      const sessionID = event.data.sessionID
      // Reads come from the local cache; refresh it before selecting the report.
      void context.data.session.message
        .sync(sessionID)
        .catch(() => {})
        .then(() => service.update(context.data.session.message.list(sessionID)))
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
            service.play()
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

    return () => {
      stopSucceeded()
      stopFailed()
    }
  },
})
