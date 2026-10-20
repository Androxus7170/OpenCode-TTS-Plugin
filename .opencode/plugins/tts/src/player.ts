export type PlayerOrder =
  | { readonly type: "play"; readonly text: string }
  | { readonly type: "pause" }
  | { readonly type: "resume" }
  | { readonly type: "stop" }

export interface Player {
  play(text: string): void
  pause(): void
  resume(): void
  stop(): void
}

/** Placeholder player for the text-only stage: it hands the text to the UI instead of speaking. */
export class PreviewPlayer implements Player {
  readonly #show: (text: string) => void

  constructor(show: (text: string) => void) {
    this.#show = show
  }

  play(text: string) {
    this.#show(text)
  }

  pause() {}

  resume() {}

  stop() {}
}
