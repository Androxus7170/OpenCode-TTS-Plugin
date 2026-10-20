export type PlayerOrder =
  | { readonly type: "play"; readonly text: string; readonly rate: number }
  | { readonly type: "pause" }
  | { readonly type: "resume" }
  | { readonly type: "stop" }

export interface Player {
  /** Speaks the text and resolves once the engine accepted the order. */
  play(text: string, rate: number): Promise<void>
  pause(): void
  resume(): void
  stop(): void
  onEnded(listener: () => void): void
  onError(listener: (message: string) => void): void
}
