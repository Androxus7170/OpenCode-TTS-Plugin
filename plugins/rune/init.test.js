const { test, expect } = require("bun:test");
const fragments = require("./fragments");
const machine = require("./machine");
const report = require("./report");

// As the server returns a `desc` page: newest first, each with its creation time.
const at = (created, id, type, text) => ({ id: id, type: type, time: { created: created }, content: text === undefined ? [] : [{ type: "text", text: text }] });
const messages = [
    at(50, "a3", "assistant", "## Listo\n\nTodo **bien** con `código`.\n\n```js\nno leer\n```\n| a | b |\n|---|---|\n| 1 | 2 |"),
    at(40, "a2", "assistant", "Voy a revisarlo."),
    { id: "a1", type: "assistant", time: { created: 30 }, content: [{ type: "tool", text: "x" }, { type: "reasoning", text: "pensando" }] },
    at(20, "u1", "user", "hazlo"),
];

test("the report is the last assistant message with text of the last turn, whatever order the server used", () => {
    expect(report.selectReport(messages)).toContain("## Listo");
    expect(report.selectReport(messages)).not.toContain("revisarlo");
    expect(report.selectReport(messages.slice().reverse())).toContain("## Listo");
    expect(report.selectReport([{ type: "user" }])).toBeNull();
    expect(report.selectReport([{ type: "assistant", content: [{ type: "tool" }] }])).toBeNull();
});

test("the report of a real turn: not the first thing said after the prompt", () => {
    const turn = [
        at(900, "a9", "assistant", "## Causa y solución\n\nYa está arreglado."),
        at(800, "a8", "assistant", "Empiezo por aplicar el arreglo."),
        at(700, "a7", "assistant", "## Causa raíz\n\nEl orden de la lista."),
        at(600, "a6", "assistant", "Empiezo por buscar la causa raíz de los dos problemas en el código del plugin y en cómo Rune dibuja esa zona."),
        { id: "a5", type: "assistant", time: { created: 500 }, content: [{ type: "tool", text: "read" }] },
        at(400, "u5", "user", "hay 2 problemas que debes encontrar y arreglar"),
        at(300, "a3", "assistant", "Informe anterior."),
        at(200, "u2", "user", "arregla el icono"),
    ];
    const expected = "## Causa y solución\n\nYa está arreglado.";
    expect(report.selectReport(turn)).toBe(expected);
    expect(report.turnReport(turn, "a6")).toBe(expected);
    expect(report.turnReport(turn, "a5")).toBe(expected);
    expect(report.turnReport(turn, "a3")).toBe("Informe anterior.");
    expect(report.turnReport(turn, "missing")).toBeNull();
    expect(report.turnReport([{ id: "a1", type: "assistant", time: { created: 1 }, content: [{ type: "tool" }] }], "a1")).toBeNull();
});
test("flattening keeps prose and accents, drops code and marks", () => {
    const text = report.flatten(report.selectReport(messages));
    expect(text).toContain("Listo");
    expect(text).toContain("Todo bien con código.");
    expect(text).toContain("a, b");
    expect(text).toContain("1, 2");
    expect(text).not.toContain("no leer");
    expect(text).not.toContain("**");
    expect(text).not.toContain("---");
    expect(report.flatten("```\nsolo codigo\n```")).toBe("");
    expect(report.flatten("Caña, niño, ¿qué?")).toBe("Caña, niño, ¿qué?");
});

// The button under a reply: while it reads it is Stop, and Stop ends the reading for good.
test("stop ends the reading and leaves the row on play", () => {
    const state = machine.create();
    machine.start(state, "s1", "m1", ["a", "b", "c"]);
    machine.advance(state);
    expect(machine.isSpeakingMessage(state, "s1", "m1")).toBe(true);
    expect(machine.isSpeakingMessage(state, "s1", "m2")).toBe(false);
    machine.stop(state);
    expect(state.state).toBe("idle");
    expect(machine.isSpeakingMessage(state, "s1", "m1")).toBe(false);
});

test("the rate steps by a quarter and stops at both ends", () => {
    expect(machine.stepRate(2, machine.RATE_STEP)).toBe(2.25);
    expect(machine.stepRate(2, -machine.RATE_STEP)).toBe(1.75);
    expect(machine.stepRate(4, machine.RATE_STEP)).toBe(4);
    expect(machine.stepRate(0.75, -machine.RATE_STEP)).toBe(0.75);
});


// A slot whose render fails draws nothing until the plugin reloads, so one unknown prop hides the
// whole row. This draws the row and the settings with a ui stand-in that rejects any prop outside
// the lists below, which name the props the host contract defines for each node.
test("the row under a reply only passes props the host contract defines", () => {
    const layout = ["key", "w", "h", "pad", "ml", "label", "help", "role", "cursor", "pin", "onPress"];
    const known = {
        button: [...layout, "text", "icon", "size", "disabled", "variant"],
        iconButton: [...layout, "text", "icon", "size", "disabled", "variant"],
        select: [...layout, "value", "placeholder", "options", "onChange"],
        text: [...layout, "size", "color", "tabular", "textAlign"],
        box: [...layout, "gap", "align", "radius", "fill", "onDrag"],
    };
    known.row = known.box;
    known.col = known.box;
    const node = (kind) => (...args) => {
        const styles = kind === "text" ? args.slice(1) : args.slice(0, 2);
        for (const style of styles) {
            if (style === null || typeof style !== "object" || Array.isArray(style)) continue;
            for (const name of Object.keys(style)) {
                if (known[kind] === undefined) throw new Error("the guard does not know the node " + kind);
                if (!known[kind].includes(name)) throw new Error(name + " on " + kind + " is not a prop of the host contract");
            }
        }
        return { kind: kind };
    };
    const ui = new Proxy({}, { get: (_target, kind) => (kind === "surface" ? () => ({}) : node(kind)) });
    const registered = { slot: null, settings: [] };
    const signal = () => ({ Version: () => 0, Fire() {}, Connect: () => () => {} });
    const services = {
        Audio: { SpeakAsync: async () => true, StopSpeaking() {}, VoicesAsync: async () => [] },
        I18n: { T: (key) => key, Locale: () => ({ id: "en" }) },
        Sessions: { Routed: () => null },
        Server: { EncodeUri: encodeURIComponent, RequestAsync: async () => ({ ok: true, json: { data: [] } }), Resource: () => ({ json: { data: [] } }) },
        Toast: { Info() {}, Error() {} },
        Store: { Value: () => Object.assign(signal(), { Changed: signal(), Get: () => ({ rate: 2, voice: "", language: "" }) }) },
    };
    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: signal,
        AddCommand() {},
        AddSlot: (slot) => { registered.slot = slot; },
        AddSetting: (setting) => { registered.settings.push(setting); },
        Disposing: signal(),
    };
    const globals = { Plugin: { defineWindow: (setup) => setup(ctx) }, task: { spawn: () => ({}) } };
    const saved = {};
    for (const name of Object.keys(globals)) { saved[name] = globalThis[name]; globalThis[name] = globals[name]; }
    try {
        const localRequire = (name) => (name === "@opencode/plugin" ? globals.Plugin : name === "@opencode/ui" ? ui : require(__dirname + "/" + name + ".js"));
        new Function("require", "module", "exports", require("node:fs").readFileSync(__dirname + "/init.js", "utf8"))(localRequire, { exports: {} }, {});
    } finally {
        for (const name of Object.keys(globals)) globalThis[name] = saved[name];
    }
    const view = { Handler: (fn) => fn, Memo: (_key, _version, draw) => draw() };
    expect(() => registered.slot.render(view, { sessionId: "s1", messageId: "m1" })).not.toThrow();
    for (const setting of registered.settings) expect(() => setting.render(view)).not.toThrow();
});


test("the limit counts UTF-8 bytes, so accents cannot overrun the host's 32 KiB", () => {
    expect(fragments.MAX).toBe(32 * 1024);
    expect(fragments.bytes("abc")).toBe(3);
    expect(fragments.bytes("á")).toBe(2);
    expect(fragments.bytes("€")).toBe(3);
    expect(fragments.bytes("🙂")).toBe(4);
    const heavy = Array(4000).fill("canción").join(" ");
    expect(fragments.bytes(heavy)).toBeGreaterThan(fragments.MAX);
    const pieces = fragments.split(heavy);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) expect(fragments.bytes(piece)).toBeLessThanOrEqual(fragments.MAX);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(heavy);
});

test("fragments never exceed the limit and keep every word", () => {
    const long = Array(60).fill("palabra").join(" ") + ". Otra frase corta.";
    const pieces = fragments.split(long, 50);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) expect(fragments.bytes(piece)).toBeLessThanOrEqual(50);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(long);
    expect(fragments.split("Una frase. Otra más.")).toEqual(["Una frase. Otra más."]);
});

test("a whole report is one fragment, so the voice starts once for it", () => {
    const report = "## Causa\n\nUna frase. Otra frase.\n\n## Solución\n\nYa está arreglado.";
    expect(fragments.split(report)).toEqual([report.split("\n").filter((line) => line.trim() !== "").join("\n")]);
    expect(fragments.split("Una respuesta de varias líneas.\nY otra.").length).toBe(1);
    const huge = Array(5000).fill("palabra").join(" ") + ".";
    const many = fragments.split(huge);
    expect(many.length).toBeGreaterThan(1);
    for (const piece of many) expect(fragments.bytes(piece)).toBeLessThanOrEqual(fragments.MAX);
    expect(many.join(" ").replace(/\s+/g, " ")).toBe(huge);
});

test("playback: start speaks, advance walks the fragments, the last one ends it", () => {
    const state = machine.create();
    machine.start(state, "s1", null, ["a", "b"]);
    expect(state.state).toBe("speaking");
    expect(state.index).toBe(0);
    expect(machine.advance(state)).toBe(true);
    expect(machine.advance(state)).toBe(false);
    expect(state.state).toBe("idle");
    machine.start(state, "s1", null, []);
    expect(state.state).toBe("idle");
});


test("invalid settings fall back to the defaults", () => {
    expect(machine.normalizeConfig({ rate: 99, voice: "x", language: "es" }).rate).toBe(machine.MAX_RATE);
    expect(machine.normalizeConfig({ rate: "rapido" }).rate).toBe(machine.DEFAULT_RATE);
    expect(machine.normalizeConfig(null).voice).toBe("");
    expect(machine.normalizeConfig({ language: "es-419" }).language).toBe("");
});

test("the language of a voice is its base tag", () => {
    expect(machine.baseLanguage("es-419")).toBe("es");
    expect(machine.baseLanguage("ES")).toBe("es");
    expect(machine.baseLanguage("es_BO")).toBe("es");
    expect(machine.baseLanguage("zh-Hant-TW")).toBe("zh");
    expect(machine.baseLanguage("chr-US-Qaaa-x-west")).toBe("chr");
    expect(machine.baseLanguage("es--419")).toBe("");
    expect(machine.baseLanguage("es-419-")).toBe("");
    expect(machine.baseLanguage("english")).toBe("");
    expect(machine.baseLanguage("")).toBe("");
    expect(machine.baseLanguage(null)).toBe("");
});

test("the language filter keeps the regional voices and never empties the list", () => {
    const voices = [
        { id: "roa/es", name: "Spanish (Spain)", locale: "es" },
        { id: "roa/es-419", name: "Spanish (Latin America)", locale: "es-419" },
        { id: "gmw/en", name: "English", locale: "en" },
    ];
    expect(machine.voicesIn(voices, "es").length).toBe(2);
    expect(machine.voicesIn(voices, "").length).toBe(3);
    expect(machine.filterVoices(voices, "de").length).toBe(3);
    expect(machine.languagesIn(voices)).toEqual(["en", "es"]);
    expect(machine.filterVoices(null, "es")).toEqual([]);
});

test("the host gets a voice id without the path separator it rejects", () => {
    expect(machine.speakId({ id: "roa/es", locale: "es" })).toBe("es");
    expect(machine.speakId({ id: "roa/es-419", locale: "es-419" })).toBe("es-419");
    expect(machine.speakId({ id: "iro/chr", locale: "chr-US-Qaaa-x-west" })).toBe("chr");
    expect(machine.speakId({ id: "Microsoft David", locale: "en-US" })).toBe("Microsoft David");
    expect(machine.speakId({ id: "", locale: "../../etc/passwd" })).toBe("");
    expect(machine.speakId(null)).toBe("");
    expect(machine.safeVoiceId("roa/es")).toBe(false);
    expect(machine.safeVoiceId("-v")).toBe(false);
    expect(machine.safeVoiceId("..")).toBe(false);
});

test("a saved voice survives only while the language filter shows it", () => {
    const voices = [
        { id: "gmw/en", name: "English", locale: "en" },
        { id: "roa/es", name: "Spanish (Spain)", locale: "es" },
    ];
    expect(machine.keptVoice(voices, "es", "roa/es")).toBe("roa/es");
    expect(machine.keptVoice(voices, "es", "gmw/en")).toBe("");
    expect(machine.keptVoice(voices, "", "gmw/en")).toBe("gmw/en");
    // A language with no voices falls back to the whole list, so the voice stays visible.
    expect(machine.keptVoice(voices, "de", "gmw/en")).toBe("gmw/en");
    // A list that loaded empty, and a voice that is not installed any more, read with the default.
    expect(machine.keptVoice([], "es", "roa/es")).toBe("");
    expect(machine.keptVoice(voices, "es", "")).toBe("");
});

test("a voice the host parsed with the other-languages column is repaired", () => {
    expect(machine.repairVoice({ id: "6", name: "Spanish_(Latin_America) roa/es-419 (es-mx", locale: "es-419" })).toEqual({
        id: "roa/es-419",
        name: "Spanish_(Latin_America)",
        locale: "es-419",
    });
    expect(machine.repairVoice({ id: "gmw/en", name: "English", locale: "en" })).toEqual({ id: "gmw/en", name: "English", locale: "en" });
    expect(machine.repairVoice({ id: "6", name: "no file token", locale: "es" })).toBeNull();
    expect(machine.repairVoices([null, { id: "6", name: "no file token", locale: "es" }])).toEqual([]);
});
