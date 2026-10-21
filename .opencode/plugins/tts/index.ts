import { Plugin } from "@opencode/plugin"

/** The package needs a server entrypoint even though all the logic lives in the TUI half. */
export default Plugin.define({
  id: "opencode-tts-plugin",
  setup() {},
})
