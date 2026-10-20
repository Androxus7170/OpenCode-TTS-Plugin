import { describe, expect, test } from "bun:test"
import { PreviewPlayer, type Player, type PlayerOrder } from "../src/player.ts"
import { createTtsService } from "../src/service.ts"
import type { Message, Part } from "../src/report.ts"

const user = (text: string): Message => ({ type: "user", text })
const assistant = (...content: Part[]): Message => ({ type: "assistant", content })
const text = (value: string): Part => ({ type: "text", text: value })
const reasoning = (value: string): Part => ({ type: "reasoning", text: value })
const tool = (): Part => ({ type: "tool" })

class FakePlayer implements Player {
  readonly orders: PlayerOrder[] = []

  play(text: string) {
    this.orders.push({ type: "play", text })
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
}

function setup() {
  const player = new FakePlayer()
  const notices: string[] = []
  const service = createTtsService({
    player,
    notify: (notice) => notices.push(notice.message),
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
      service.update(messages)
      expect(service.report()).toBe(expected)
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
    test(name, () => {
      const { service, player } = setup()
      service.update([user("lee"), assistant(text(markdown))])
      expect(service.play()).toBe(true)
      expect(player.orders).toEqual([{ type: "play", text: expected }])
    })
  }

  test("a report made only of code is empty and warns", () => {
    const { service, player, notices } = setup()
    service.update([user("lee"), assistant(text("```ts\nconst x = 1\n```"))])
    expect(service.play()).toBe(false)
    expect(player.orders).toEqual([])
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain("texto")
  })
})

describe("play, pause and stop", () => {
  test("play speaks the selected report", () => {
    const { service, player } = setup()
    service.update([user("lee"), assistant(text("Hola."))])
    expect(service.play()).toBe(true)
    expect(player.orders).toEqual([{ type: "play", text: "Hola." }])
    expect(service.state()).toBe("playing")
  })

  test("pause pauses, play resumes and stop resets", () => {
    const { service, player } = setup()
    service.update([user("lee"), assistant(text("Hola."))])
    service.play()
    expect(service.pause()).toBe(true)
    expect(service.state()).toBe("paused")
    expect(service.play()).toBe(true)
    expect(service.state()).toBe("playing")
    expect(service.stop()).toBe(true)
    expect(service.state()).toBe("idle")
    expect(player.orders).toEqual([
      { type: "play", text: "Hola." },
      { type: "pause" },
      { type: "resume" },
      { type: "stop" },
    ])
  })

  test("play after stop starts the report again", () => {
    const { service, player } = setup()
    service.update([user("lee"), assistant(text("Hola."))])
    service.play()
    service.stop()
    expect(service.play()).toBe(true)
    expect(player.orders).toEqual([
      { type: "play", text: "Hola." },
      { type: "stop" },
      { type: "play", text: "Hola." },
    ])
  })

  test("pause and stop do nothing while idle", () => {
    const { service, player } = setup()
    service.update([user("lee"), assistant(text("Hola."))])
    expect(service.pause()).toBe(false)
    expect(service.stop()).toBe(false)
    expect(player.orders).toEqual([])
  })

  test("play without a report does nothing and stays silent", () => {
    const { service, player, notices } = setup()
    service.update([user("hola")])
    expect(service.play()).toBe(false)
    expect(player.orders).toEqual([])
    expect(notices).toEqual([])
    expect(service.state()).toBe("idle")
  })

  test("detecting a report does not auto-play it", () => {
    const { service, player } = setup()
    service.update([user("lee"), assistant(text("Hola."))])
    expect(player.orders).toEqual([])
    expect(service.state()).toBe("idle")
  })

  test("the preview player hands the prepared text to the UI", () => {
    const shown: string[] = []
    const service = createTtsService({
      player: new PreviewPlayer((text) => shown.push(text)),
    })
    service.update([user("lee"), assistant(text("**Hola**."))])
    service.play()
    expect(shown).toEqual(["Hola."])
  })
})
