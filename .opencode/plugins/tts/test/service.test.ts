import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Player, PlayerOrder } from "../src/player.ts"
import { createTtsService, type TtsNotice, type TtsState } from "../src/service.ts"
import type { Message, Part } from "../src/report.ts"

const user = (text: string): Message => ({ type: "user", text })
const assistant = (...content: Part[]): Message => ({ type: "assistant", content })
const text = (value: string): Part => ({ type: "text", text: value })
const reasoning = (value: string): Part => ({ type: "reasoning", text: value })
const tool = (): Part => ({ type: "tool" })

const SESSION = "ses_test"

class FakePlayer implements Player {
  readonly orders: PlayerOrder[] = []
  nextPlay: Promise<void> = Promise.resolve()
  nextFilePlay: Promise<void> = Promise.resolve()
  #ended: (() => void) | undefined
  #error: ((message: string) => void) | undefined

  play(text: string, rate: number) {
    this.orders.push({ type: "play", text, rate })
    return this.nextPlay
  }

  playFile(file: string, rate: number) {
    this.orders.push({ type: "play-file", file, rate })
    return this.nextFilePlay
  }

  preloadError: Error | undefined

  preloadFile(file: string) {
    this.orders.push({ type: "preload", file })
    if (this.preloadError) throw this.preloadError
  }

  pause() {
    this.orders.push({ type: "pause" })
  }

  resume() {
    this.orders.push({ type: "resume" })
  }

  stop() {
    this.orders.push({ type: "stop" })
  }

  onEnded(listener: () => void) {
    this.#ended = listener
  }

  onError(listener: (message: string) => void) {
    this.#error = listener
  }

  ended() {
    this.#ended?.()
  }

  fail(message: string) {
    this.#error?.(message)
  }
}

function setup(options: { rate?: number; startingNoticeMs?: number } = {}) {
  const player = new FakePlayer()
  const notices: TtsNotice[] = []
  const service = createTtsService({
    player,
    notify: (notice) => notices.push(notice),
    // Exercise the SAPI path at the measured 1.5× anchor; config tests cover the product defaults.
    engine: "sapi",
    rate: options.rate ?? 1.5,
    startingNoticeMs: options.startingNoticeMs,
  })
  return { service, player, notices }
}

describe("report selection", () => {
  const cases: Array<{
    name: string
    messages: Message[]
    expected: string | undefined
  }> = [
    {
      name: "takes the assistant message with text",
      messages: [user("lee el informe"), assistant(text("Informe completo."))],
      expected: "Informe completo.",
    },
    {
      name: "takes the last assistant message with text in the turn",
      messages: [user("lee"), assistant(text("Borrador.")), assistant(text("Informe final."))],
      expected: "Informe final.",
    },
    {
      name: "stops at the user message and ignores the previous turn",
      messages: [user("antes"), assistant(text("Turno anterior.")), user("ahora"), assistant(text("Turno actual."))],
      expected: "Turno actual.",
    },
    {
      name: "joins only text parts and skips reasoning and tools",
      messages: [
        user("lee"),
        assistant(text("Primera parte."), reasoning("Pensando..."), tool(), text("Segunda parte.")),
      ],
      expected: "Primera parte.\n\nSegunda parte.",
    },
    {
      name: "falls back to an earlier assistant message with text",
      messages: [user("lee"), assistant(text("Informe.")), assistant(tool())],
      expected: "Informe.",
    },
    {
      name: "has no report without a user message",
      messages: [assistant(text("Sin turno."))],
      expected: undefined,
    },
    {
      name: "has no report when the last user message starts the turn",
      messages: [user("hola")],
      expected: undefined,
    },
    {
      name: "ignores duplicate reasoning-only text parts",
      messages: [user("lee"), assistant(reasoning("Solo pensamiento."), tool())],
      expected: undefined,
    },
  ]

  for (const { name, messages, expected } of cases) {
    test(name, () => {
      const { service } = setup()
      service.update(SESSION, messages)
      expect(service.report(SESSION)).toBe(expected)
    })
  }
})

describe("markdown flattening", () => {
  const cases: Array<{ name: string; markdown: string; expected: string }> = [
    {
      name: "omits fenced code blocks",
      markdown: "Introducción.\n\n```ts\nconst x = 1\n```\n\nConclusión.",
      expected: "Introducción.\nConclusión.",
    },
    {
      name: "omits tilde fenced code blocks",
      markdown: "Antes.\n\n~~~powershell\nGet-Date\n~~~\n\nDespués.",
      expected: "Antes.\nDespués.",
    },
    {
      name: "omits an unclosed fence to the end",
      markdown: "Visible.\n\n```js\nconst x = 1",
      expected: "Visible.",
    },
    {
      name: "flattens tables without the separator row",
      markdown: "| Nombre | Edad |\n| --- | ---: |\n| Ana | 30 |\n| Luis | 25 |",
      expected: "Nombre, Edad\nAna, 30\nLuis, 25",
    },
    {
      name: "flattens tables without outer pipes",
      markdown: "Nombre | Edad\n--- | ---\nAna | 30",
      expected: "Nombre, Edad\nAna, 30",
    },
    {
      name: "flattens a single-column table",
      markdown: "| h |\n| --- |\n| v |",
      expected: "h\nv",
    },
    {
      name: "keeps link labels and omits images",
      markdown: "Mira [la guía](https://example.com) y ![diagrama](img.png) esto.",
      expected: "Mira la guía y esto.",
    },
    {
      name: "removes inline code marks and keeps the text",
      markdown: "Ejecuta `bun test` al final.",
      expected: "Ejecuta bun test al final.",
    },
    {
      name: "keeps accents and Spanish punctuation",
      markdown: "Información: ñandú, ¿qué tal? ¡Ándale!",
      expected: "Información: ñandú, ¿qué tal? ¡Ándale!",
    },
    {
      name: "strips headings, quotes, lists, numbering and emphasis",
      markdown:
        "# Título\n\n> Cita\n\n- uno\n* dos\n+ tres\n1. cuatro\n2) cinco\n\n**Fuerte**, *énfasis*, ~~tachado~~ y _cursiva_.",
      expected: "Título\nCita\nuno\ndos\ntres\ncuatro\ncinco\nFuerte, énfasis, tachado y cursiva.",
    },
    {
      name: "removes HTML tags",
      markdown: "<b>Hola</b> <span>mundo</span>.",
      expected: "Hola mundo.",
    },
    {
      name: "removes horizontal rules",
      markdown: "Arriba.\n\n---\n\nAbajo.",
      expected: "Arriba.\nAbajo.",
    },
  ]

  for (const { name, markdown, expected } of cases) {
    test(name, async () => {
      const { service, player } = setup()
      service.update(SESSION, [user("lee"), assistant(text(markdown))])
      expect(await service.play(SESSION)).toBe(true)
      expect(player.orders).toEqual([{ type: "play", text: expected, rate: 4 }])
    })
  }

  test("a report made only of code is empty and warns", async () => {
    const { service, player, notices } = setup()
    service.update(SESSION, [user("lee"), assistant(text("```ts\nconst x = 1\n```"))])
    expect(await service.play(SESSION)).toBe(false)
    expect(player.orders).toEqual([])
    expect(notices).toHaveLength(1)
    expect(notices[0].message).toContain("texto")
  })
})

describe("play, pause and stop", () => {
  test("play speaks the selected report", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    expect(await service.play(SESSION)).toBe(true)
    expect(player.orders).toEqual([{ type: "play", text: "Hola.", rate: 4 }])
    expect(service.state()).toBe("playing")
  })

  test("play is starting until the player accepts the order", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    const gate = Promise.withResolvers<void>()
    player.nextPlay = gate.promise

    const played = service.play(SESSION)
    expect(service.state()).toBe("starting")

    gate.resolve()
    expect(await played).toBe(true)
    expect(service.state()).toBe("playing")
  })

  test("a slow start warns after the notice delay", async () => {
    const { service, player, notices } = setup({ startingNoticeMs: 10 })
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    const gate = Promise.withResolvers<void>()
    player.nextPlay = gate.promise

    const played = service.play(SESSION)
    await Bun.sleep(50)

    expect(service.state()).toBe("starting")
    expect(notices).toEqual([
      { variant: "warning", message: "La reproducción tarda más de lo esperado en empezar." },
    ])

    gate.resolve()
    expect(await played).toBe(true)
    expect(service.state()).toBe("playing")
    expect(notices).toHaveLength(1)
    service.dispose()
  })

  test("a fast start does not warn", async () => {
    const { service, notices } = setup({ startingNoticeMs: 10 })
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])

    expect(await service.play(SESSION)).toBe(true)
    await Bun.sleep(50)

    expect(notices).toEqual([])
    service.dispose()
  })

  test("pause pauses, play resumes and stop resets", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    await service.play(SESSION)
    expect(service.pause()).toBe(true)
    expect(service.state()).toBe("paused")
    expect(await service.play(SESSION)).toBe(true)
    expect(service.state()).toBe("playing")
    expect(service.stop()).toBe(true)
    expect(service.state()).toBe("idle")
    expect(player.orders).toEqual([
      { type: "play", text: "Hola.", rate: 4 },
      { type: "pause" },
      { type: "resume" },
      { type: "stop" },
    ])
  })

  test("ended returns to idle and the next play restarts", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    await service.play(SESSION)

    player.ended()
    expect(service.state()).toBe("idle")

    expect(await service.play(SESSION)).toBe(true)
    expect(service.state()).toBe("playing")
    expect(player.orders).toEqual([
      { type: "play", text: "Hola.", rate: 4 },
      { type: "play", text: "Hola.", rate: 4 },
    ])
  })

  test("a player failure stops playback, warns once and the next play works", async () => {
    const { service, player, notices } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    await service.play(SESSION)

    player.fail("No se encontró la voz configurada.")
    expect(service.state()).toBe("idle")
    expect(notices).toEqual([{ variant: "error", message: "No se encontró la voz configurada." }])

    expect(await service.play(SESSION)).toBe(true)
    expect(service.state()).toBe("playing")
  })

  test("a play order that cannot start warns and returns to idle", async () => {
    const { service, player, notices } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    player.nextPlay = Promise.reject(new Error("no se pudo lanzar pwsh"))

    expect(await service.play(SESSION)).toBe(false)
    expect(service.state()).toBe("idle")
    expect(notices).toHaveLength(1)
    expect(notices[0].message).toContain("no se pudo lanzar pwsh")
  })
  test("a report that arrives while paused discards the paused session", async () => {
    const { service, player, notices } = setup()
    service.update(SESSION, [user("primero"), assistant(text("Primero."))])
    await service.play(SESSION)
    service.pause()

    service.update(SESSION, [user("segundo"), assistant(text("Segundo."))])
    expect(service.state()).toBe("idle")
    expect(player.orders.at(-1)).toEqual({ type: "stop" })
    expect(notices).toEqual([])

    expect(await service.play(SESSION)).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "play", text: "Segundo.", rate: 4 })
  })

  test("a report that arrives while playing does not interrupt it", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("primero"), assistant(text("Primero."))])
    await service.play(SESSION)

    service.update(SESSION, [user("segundo"), assistant(text("Segundo."))])
    expect(service.state()).toBe("playing")
    expect(player.orders).toEqual([{ type: "play", text: "Primero.", rate: 4 }])

    player.ended()
    expect(service.state()).toBe("idle")
    expect(await service.play(SESSION)).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "play", text: "Segundo.", rate: 4 })
  })



  test("stop while starting cancels the pending play", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    const gate = Promise.withResolvers<void>()
    player.nextPlay = gate.promise

    const played = service.play(SESSION)
    expect(service.state()).toBe("starting")
    expect(service.stop()).toBe(true)
    expect(service.state()).toBe("idle")

    gate.resolve()
    expect(await played).toBe(false)
    expect(service.state()).toBe("idle")
    expect(player.orders).toEqual([
      { type: "play", text: "Hola.", rate: 4 },
      { type: "stop" },
    ])
  })

  test("play after stop starts the report again", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    await service.play(SESSION)
    service.stop()
    expect(await service.play(SESSION)).toBe(true)
    expect(player.orders).toEqual([
      { type: "play", text: "Hola.", rate: 4 },
      { type: "stop" },
      { type: "play", text: "Hola.", rate: 4 },
    ])
  })

  test("pause and stop do nothing while idle", () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    expect(service.pause()).toBe(false)
    expect(service.stop()).toBe(false)
    expect(player.orders).toEqual([])
  })

  test("play while playing does nothing", async () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    await service.play(SESSION)
    expect(await service.play(SESSION)).toBe(false)
    expect(player.orders).toHaveLength(1)
  })

  test("play without a report does nothing and stays silent", async () => {
    const { service, player, notices } = setup()
    service.update(SESSION, [user("hola")])
    expect(await service.play(SESSION)).toBe(false)
    expect(player.orders).toEqual([])
    expect(notices).toEqual([])
    expect(service.state()).toBe("idle")
  })

  test("detecting a report does not auto-play it", () => {
    const { service, player } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    expect(player.orders).toEqual([])
    expect(service.state()).toBe("idle")
  })
})

describe("multiple sessions", () => {
  const alfa = [user("lee"), assistant(text("Alfa."))]
  const beta = [user("lee"), assistant(text("Beta."))]

  test("each session keeps its own report", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    service.update("b", beta)
    expect(service.report("a")).toBe("Alfa.")
    expect(service.report("b")).toBe("Beta.")

    expect(await service.play("a")).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "play", text: "Alfa.", rate: 4 })
    service.stop()
    expect(await service.play("b")).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "play", text: "Beta.", rate: 4 })
  })

  test("a turn from another session does not cut a pause", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    await service.play("a")
    service.pause()

    service.update("b", beta)

    expect(service.state()).toBe("paused")
    expect(player.orders).toEqual([
      { type: "play", text: "Alfa.", rate: 4 },
      { type: "pause" },
    ])
    expect(await service.play("a")).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "resume" })
  })

  test("a turn from the paused session discards the pause", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    await service.play("a")
    service.pause()

    service.update("a", beta)

    expect(service.state()).toBe("idle")
    expect(player.orders.at(-1)).toEqual({ type: "stop" })
    expect(await service.play("a")).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "play", text: "Beta.", rate: 4 })
  })

  test("play on another session while paused switches playback", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    await service.play("a")
    service.pause()
    service.update("b", beta)

    expect(await service.play("b")).toBe(true)
    expect(player.orders).toEqual([
      { type: "play", text: "Alfa.", rate: 4 },
      { type: "pause" },
      { type: "stop" },
      { type: "play", text: "Beta.", rate: 4 },
    ])
  })

  test("play without a report for that session does not fall back", async () => {
    const { service, player } = setup()
    service.update("a", alfa)

    expect(await service.play("b")).toBe(false)
    expect(player.orders).toEqual([])
    expect(service.state()).toBe("idle")
  })

  test("a turn from another session does not interrupt playback", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    await service.play("a")

    service.update("b", beta)

    expect(service.state()).toBe("playing")
    expect(player.orders).toEqual([{ type: "play", text: "Alfa.", rate: 4 }])
  })

  test("play on another session without a report keeps the pause", async () => {
    const { service, player } = setup()
    service.update("a", alfa)
    await service.play("a")
    service.pause()

    expect(await service.play("b")).toBe(false)
    expect(service.state()).toBe("paused")
    expect(player.orders).toEqual([
      { type: "play", text: "Alfa.", rate: 4 },
      { type: "pause" },
    ])
  })

  test("play on another session with a code-only report keeps the pause", async () => {
    const { service, player, notices } = setup()
    service.update("a", alfa)
    await service.play("a")
    service.pause()
    service.update("b", [user("lee"), assistant(text("```ts\nconst x = 1\n```"))])

    expect(await service.play("b")).toBe(false)
    expect(service.state()).toBe("paused")
    expect(player.orders).toEqual([
      { type: "play", text: "Alfa.", rate: 4 },
      { type: "pause" },
    ])
    expect(notices).toHaveLength(1)
    expect(notices[0].message).toContain("solo código")
  })
})

describe("state subscription", () => {
  test("a subscriber is notified on every state change", async () => {
    const { service } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    const states: TtsState[] = []
    service.subscribe((state) => states.push(state))

    await service.play(SESSION)
    service.pause()
    service.stop()

    expect(states).toEqual(["starting", "playing", "paused", "idle"])
  })

  test("unsubscribing stops the notifications", async () => {
    const { service } = setup()
    service.update(SESSION, [user("lee"), assistant(text("Hola."))])
    const states: TtsState[] = []
    const off = service.subscribe((state) => states.push(state))

    await service.play(SESSION)
    off()
    service.pause()

    expect(states).toEqual(["starting", "playing"])
  })
})

describe("rate", () => {
  const cases: Array<{ multiplier: number; engineRate: number }> = [
    { multiplier: 1, engineRate: 0 },
    { multiplier: 1.5, engineRate: 4 },
    { multiplier: 2, engineRate: 6 },
  ]

  for (const { multiplier, engineRate } of cases) {
    test(`rate ${multiplier} is applied as engine rate ${engineRate}`, async () => {
      const { service, player } = setup({ rate: multiplier })
      service.update(SESSION, [user("lee"), assistant(text("Hola."))])
      expect(await service.play(SESSION)).toBe(true)
      expect(player.orders).toEqual([{ type: "play", text: "Hola.", rate: engineRate }])
    })
  }
})


const first = `${"a".repeat(150)}.`
const second = `${"b".repeat(150)}.`
const third = `${"c".repeat(150)}.`
const report = `${first} ${second} ${third}`

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const encode = (value: string) => new TextEncoder().encode(value)

function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".mp3"))
  } catch {
    return []
  }
}

function fileOrders(player: FakePlayer) {
  return player.orders.filter(
    (order): order is Extract<PlayerOrder, { type: "play-file" }> => order.type === "play-file",
  )
}

function googleSetup(options: { rate?: number; synthesize?: (text: string) => Promise<Uint8Array> } = {}) {
  const player = new FakePlayer()
  const notices: string[] = []
  const requests: string[] = []
  const dir = mkdtempSync(join(tmpdir(), "opencode-tts-test-"))
  tempDirs.push(dir)
  const service = createTtsService({
    player,
    notify: (notice) => notices.push(notice.message),
    rate: options.rate,
    engine: "google",
    language: "es",
    tempDir: dir,
    synthesize: async (value) => {
      requests.push(value)
      return options.synthesize ? options.synthesize(value) : encode(value)
    },
  })
  return { service, player, notices, requests, dir }
}

describe("google engine", () => {
  test("plays every fragment in order and prefetches the next", async () => {
    const { service, player, requests, dir } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(report))])

    expect(await service.play(SESSION)).toBe(true)
    expect(service.state()).toBe("playing")
    await settle()

    expect(requests).toEqual([first, second])
    expect(fileOrders(player)).toHaveLength(1)
    expect(fileOrders(player)[0].rate).toBe(2)
    expect(readFileSync(fileOrders(player)[0].file, "utf8")).toBe(first)
    expect(filesIn(dir)).toHaveLength(2)

    player.ended()
    await settle()
    expect(fileOrders(player)).toHaveLength(2)
    expect(readFileSync(fileOrders(player)[1].file, "utf8")).toBe(second)
    expect(requests).toEqual([first, second, third])

    player.ended()
    await settle()
    expect(fileOrders(player)).toHaveLength(3)
    expect(readFileSync(fileOrders(player)[2].file, "utf8")).toBe(third)

    player.ended()
    await settle()
    expect(service.state()).toBe("idle")
    expect(filesIn(dir)).toEqual([])

    expect(requests).toEqual([first, second, third])
    for (const fragment of requests) expect(fragment.length).toBeLessThanOrEqual(180)
    expect(requests.join(" ")).toBe(report)
  })

  test("preloads the next fragment before its play order", async () => {
    const { service, player } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(`${first} ${second}`))])

    expect(await service.play(SESSION)).toBe(true)
    await settle()

    expect(player.orders.map((order) => order.type)).toEqual(["play-file", "preload"])
    const preload = player.orders[1]
    if (preload.type !== "preload") throw new Error("expected a preload order")
    expect(preload.file.endsWith("1.mp3")).toBe(true)
    expect(readFileSync(preload.file, "utf8")).toBe(second)

    player.ended()
    await settle()

    expect(player.orders.map((order) => order.type)).toEqual(["play-file", "preload", "play-file"])
    expect(fileOrders(player)[1].file).toBe(preload.file)
  })

  test("a preload failure is silent and playback continues", async () => {
    const { service, player, notices } = googleSetup()
    player.preloadError = new Error("no se pudo precargar")
    service.update(SESSION, [user("lee"), assistant(text(`${first} ${second}`))])

    expect(await service.play(SESSION)).toBe(true)
    await settle()
    expect(service.state()).toBe("playing")
    expect(notices).toEqual([])

    player.ended()
    await settle()

    expect(notices).toEqual([])
    expect(service.state()).toBe("playing")
    expect(fileOrders(player)).toHaveLength(2)
    expect(readFileSync(fileOrders(player)[1].file, "utf8")).toBe(second)
  })

  test("applies the shared rate to Google playback", async () => {
    const { service, player } = googleSetup({ rate: 0.75 })
    service.update(SESSION, [user("lee"), assistant(text(first))])
    expect(await service.play(SESSION)).toBe(true)
    expect(fileOrders(player)[0].rate).toBe(0.75)
  })

  test("caps the configured rate for Google playback", async () => {
    const { service, player } = googleSetup({ rate: 5 })
    service.update(SESSION, [user("lee"), assistant(text(first))])
    expect(await service.play(SESSION)).toBe(true)
    expect(fileOrders(player)[0].rate).toBe(4)
  })

  test("pause and resume keep the fragment and then continue", async () => {
    const { service, player, requests } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(`${first} ${second}`))])
    await service.play(SESSION)
    await settle()

    expect(service.pause()).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "pause" })
    expect(await service.play(SESSION)).toBe(true)
    expect(player.orders.at(-1)).toEqual({ type: "resume" })
    expect(requests).toEqual([first, second])
    expect(fileOrders(player)).toHaveLength(1)

    player.ended()
    await settle()
    expect(fileOrders(player)).toHaveLength(2)
  })

  test("stop between fragments stops playback and removes the temporaries", async () => {
    const { service, player, dir } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(report))])
    await service.play(SESSION)
    await settle()
    expect(filesIn(dir).length).toBeGreaterThan(0)

    expect(service.stop()).toBe(true)
    expect(service.state()).toBe("idle")
    expect(player.orders.at(-1)).toEqual({ type: "stop" })
    expect(filesIn(dir)).toEqual([])

    player.ended()
    await settle()
    expect(fileOrders(player)).toHaveLength(1)
  })

  test("a failed prefetch stops, warns and does not fall back to offline", async () => {
    const { service, player, notices, dir } = googleSetup({
      synthesize: async (value) => {
        if (value === second) throw new Error("Google TTS falló con HTTP 429.")
        return encode(value)
      },
    })
    service.update(SESSION, [user("lee"), assistant(text(report))])

    expect(await service.play(SESSION)).toBe(true)
    await settle()

    expect(service.state()).toBe("idle")
    expect(notices).toEqual(["Google TTS falló con HTTP 429."])
    expect(filesIn(dir)).toEqual([])
    expect(player.orders.some((order) => order.type === "stop")).toBe(true)
    expect(player.orders.every((order) => order.type !== "play")).toBe(true)

    player.ended()
    await settle()
    expect(fileOrders(player)).toHaveLength(1)
  })

  test("a fragment that cannot start warns and returns to idle", async () => {
    const { service, player, notices, dir } = googleSetup()
    player.nextFilePlay = Promise.reject(new Error("no se pudo abrir el MP3"))
    service.update(SESSION, [user("lee"), assistant(text(first))])

    expect(await service.play(SESSION)).toBe(false)
    expect(service.state()).toBe("idle")
    expect(notices).toEqual(["no se pudo abrir el MP3"])
    expect(filesIn(dir)).toEqual([])
  })

  test("dispose removes the temporary files", async () => {
    const { service, dir } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(report))])
    await service.play(SESSION)
    await settle()
    expect(filesIn(dir).length).toBeGreaterThan(0)

    service.dispose()
    expect(service.state()).toBe("idle")
    expect(filesIn(dir)).toEqual([])
  })
  test("a new report while paused removes the paused fragments", async () => {
    const { service, player, dir } = googleSetup()
    service.update(SESSION, [user("lee"), assistant(text(report))])
    await service.play(SESSION)
    await settle()
    expect(filesIn(dir).length).toBeGreaterThan(0)

    service.pause()
    service.update(SESSION, [user("nuevo"), assistant(text(first))])

    expect(service.state()).toBe("idle")
    expect(player.orders.at(-1)).toEqual({ type: "stop" })
    expect(filesIn(dir)).toEqual([])
  })


})
