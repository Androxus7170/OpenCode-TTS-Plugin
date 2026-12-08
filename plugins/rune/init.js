// TTS: reads a session's assistant report aloud with the system voice. A Read button under each
// assistant turn reads that turn and becomes Stop while it does: the host can stop speech but not
// pause it. `Audio.SpeakAsync` speaks one fragment at a time.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const fragments = require("./fragments");
const machine = require("./machine");
const report = require("./report");

// The same box and left offset as the host's Copy button, so both glyphs share one vertical line.
const READ_BUTTON = Object.freeze({ size: "small", w: 20, h: 20, ml: -2 });
const MUTED = Object.freeze({ size: 12, color: "text-weak" });
const BODY = Object.freeze({ size: 13, color: "text-base" });
const VOICE_SELECT = Object.freeze({ w: 170 });
const STEP_BUTTON = Object.freeze({ size: "small", w: 20, h: 20 });

module.exports = plugin.defineWindow((ctx) => {
    const Audio = ctx.GetService("Audio");
    const I18n = ctx.GetService("I18n");
    const Server = ctx.GetService("Server");
    const Toast = ctx.GetService("Toast");
    const Store = ctx.GetService("Store");

    // No `language` in the defaults: the first run follows the app language and only a stored ""
    // means every language on purpose.
    const config = Store.Value("config", { rate: machine.DEFAULT_RATE, voice: "" });
    function settings() {
        const saved = machine.normalizeConfig(config.Get());
        const raw = config.Get();
        if (raw === null || typeof raw !== "object" || typeof raw.language !== "string") {
            saved.language = machine.baseLanguage(I18n.Locale().id);
        }
        return saved;
    }
    const state = machine.create();
    const changed = ctx.CreateSignal();
    const voices = ctx.CreateSignal();
    let voiceList = null;

    function messagesPath(sessionId) {
        return `/api/session/${Server.EncodeUri(sessionId)}/message?limit=100&order=desc`;
    }

    function messagesOf(res) {
        return res.json !== null && typeof res.json === "object" && Array.isArray(res.json.data) ? res.json.data : [];
    }

    function speakOptions() {
        const s = settings();
        const opts = { rate: s.rate };
        if (s.voice === "") return opts;
        const list = voiceList !== null ? voiceList : [];
        const voice = list.find((candidate) => candidate.id === s.voice);
        if (voice !== undefined) {
            const id = machine.speakId(voice);
            if (id !== "") opts.voice = id;
        } else if (list.length === 0) {
            // The list has not loaded: a saved "roa/es" still becomes the "es" the host accepts.
            const id = machine.speakId({ id: s.voice, locale: "" });
            if (id !== "") opts.voice = id;
        }
        // A saved voice that is no longer installed reads with the system voice, not with an error.
        return opts;
    }

    // Every start and stop moves the token: a loop whose token is no longer current ends itself.
    let token = 0;

    function notify() {
        changed.Fire();
    }

    function stopAll() {
        token += 1;
        machine.stop(state);
        Audio.StopSpeaking();
        notify();
    }

    // Speaks from the current fragment to the end of the report. After each utterance it checks
    // that this loop is still the active one: a stop during the utterance ended it.
    async function run(mine) {
        while (mine === token && state.state === "speaking") {
            const index = state.index;
            const ok = await Audio.SpeakAsync(state.fragments[index], speakOptions());
            if (mine !== token || state.state !== "speaking") return;
            if (!ok) {
                stopAll();
                Toast.Error(I18n.T("speakFailed"));
                return;
            }
            if (!machine.advance(state)) {
                notify();
                return;
            }
        }
    }

    function startPlayback(sessionId, messageId, text) {
        const words = report.flatten(text);
        const pieces = words === "" ? [] : fragments.split(words);
        if (pieces.length === 0) {
            Toast.Info(I18n.T("empty"));
            return;
        }
        token += 1;
        machine.start(state, sessionId, messageId, pieces);
        notify();
        task.spawn(run, token);
    }

    async function readMessage(sessionId, messageId) {
        const res = await Server.RequestAsync("GET", messagesPath(sessionId));
        if (!res.ok) {
            Toast.Error(I18n.T("loadFailed"), res.error || String(res.status));
            return;
        }
        const text = report.turnReport(messagesOf(res), messageId);
        if (text === null) {
            Toast.Info(I18n.T("nothing"));
            return;
        }
        startPlayback(sessionId, messageId, text);
    }

    // The voices the language filter leaves: the reply row and the setting share the same list.
    function visibleVoices() {
        const list = voiceList !== null && voices.Version() > 0 ? voiceList : [];
        return machine.filterVoices(list, settings().language);
    }

    function voiceOptions() {
        const options = [{ value: "", label: I18n.T("setting.voiceSystem") }];
        for (const voice of visibleVoices()) {
            options.push({ value: voice.id, label: `${voice.name} (${voice.locale})` });
        }
        return options;
    }

    function setVoice(value) {
        config.Set({ ...settings(), voice: typeof value === "string" ? value : "" });
    }

    // A saved voice of another language would leave the dropdown blank, so it becomes the default.
    function setLanguage(value) {
        const language = machine.baseLanguage(typeof value === "string" ? value : "");
        const next = { ...settings(), language };
        const matched = machine.voicesIn(voiceList !== null ? voiceList : [], language);
        if (matched.length > 0 && !matched.some((voice) => voice.id === next.voice)) next.voice = "";
        config.Set(next);
    }

    // The rate steps by a quarter: minus, the current rate, plus. The host has no slider node, and
    // a hand-built one kept the whole row from drawing, so this uses only buttons and text.
    function speedControl(view) {
        const rate = settings().rate;
        const set = (next) => config.Set({ ...settings(), rate: next });
        return ui.row({ key: "tts-speed", gap: 4, align: "center" }, [
            ui.button(STEP_BUTTON, {
                key: "tts-rate-down",
                text: "\u2212",
                label: I18n.T("action.slower"),
                disabled: rate <= machine.MIN_RATE,
                onPress: view.Handler(() => set(machine.stepRate(rate, -machine.RATE_STEP))),
            }),
            ui.text(`${rate}\u00d7`, BODY, { key: "tts-rate-value", w: 40, textAlign: "center", tabular: true }),
            ui.button(STEP_BUTTON, {
                key: "tts-rate-up",
                text: "+",
                label: I18n.T("action.faster"),
                disabled: rate >= machine.MAX_RATE,
                onPress: view.Handler(() => set(machine.stepRate(rate, machine.RATE_STEP))),
            }),
        ]);
    }

    async function loadVoices() {
        if (voiceList !== null) return;
        try {
            voiceList = machine.repairVoices(await Audio.VoicesAsync());
        } catch (error) {
            Toast.Error(I18n.T("voicesFailed"), String(error));
            return;
        }
        voices.Fire();
        // A voice saved while another engine was installed no longer exists: back to the default.
        const saved = settings().voice;
        if (saved !== "" && voiceList.length > 0 && !voiceList.some((voice) => voice.id === saved)) {
            config.Set({ ...settings(), voice: "" });
        }
    }

    // One row under each reply, beside the host's Copy button: Read (Stop while this reply
    // reads), then the voice dropdown and the speed steps.
    ctx.AddSlot({
        id: "read",
        at: "session.message.footer",
        render: (view, props) => {
            const sid = props.sessionId;
            const mid = props.messageId;
            if (sid === undefined || mid === undefined) return null;
            return view.Memo(`tts-read-${sid}:${mid}`, `${changed.Version()}:${voices.Version()}:${I18n.Locale().id}`, () => {
                const reading = machine.isSpeakingMessage(state, sid, mid);
                // While this reply reads, its button is Stop: there is no pause to come back from.
                const button = reading
                    ? ui.iconButton(READ_BUTTON, {
                          key: `tts-stop-${mid}`,
                          icon: "stop",
                          label: I18n.T("action.stop"),
                          help: I18n.T("action.stop"),
                          onPress: view.Handler(stopAll),
                      })
                    : ui.iconButton(READ_BUTTON, {
                          key: `tts-read-${mid}`,
                          icon: "play",
                          label: I18n.T("action.read"),
                          help: I18n.T("action.read"),
                          onPress: view.Handler(() => readMessage(sid, mid)),
                      });
                return ui.row({ key: "tts-actions", gap: 8, align: "center" }, [
                    button,
                    ui.select(VOICE_SELECT, {
                        key: `tts-voice-${mid}`,
                        label: I18n.T("setting.voice"),
                        options: voiceOptions(),
                        value: settings().voice,
                        placeholder: I18n.T("setting.voiceSystem"),
                        onChange: view.Handler((event) => setVoice(event.value)),
                    }),
                    speedControl(view),
                ]);
            });
        },
    });

    ctx.AddSetting({
        id: "rate",
        title: I18n.T("setting.rate"),
        description: I18n.T("setting.rateDescription"),
        keywords: "tts speed tempo",
        render: (view) => {
            const value = settings().rate;
            const step = (delta) => view.Handler(() => config.Set({ ...settings(), rate: Math.round((value + delta) * 100) / 100 }));
            return ui.row({ key: "tts-rate", w: "full", gap: 8, align: "center" }, [
                ui.text(`${value}\u00d7`, BODY),
                ui.button({ key: "tts-rate-down", text: "\u2212", size: "small", disabled: value <= machine.MIN_RATE, onPress: step(-0.25) }),
                ui.button({ key: "tts-rate-up", text: "+", size: "small", disabled: value >= machine.MAX_RATE, onPress: step(0.25) }),
            ]);
        },
    });

    ctx.AddSetting({
        id: "voice",
        title: I18n.T("setting.voice"),
        description: I18n.T("setting.voiceDescription"),
        keywords: "tts speech voice system",
        render: (view) => {
            const current = settings();
            return ui.col({ key: "tts-voice-setting", w: "full", gap: 6 }, [
                ui.text(I18n.T("setting.voiceHint"), MUTED),
                ui.select({
                    key: "tts-voice-select",
                    w: 260,
                    options: voiceOptions(),
                    value: current.voice,
                    placeholder: I18n.T("setting.voiceSystem"),
                    onChange: view.Handler((event) => config.Set({ ...current, voice: typeof event.value === "string" ? event.value : "" })),
                }),
            ]);
        },
    });

    ctx.AddSetting({
        id: "language",
        title: I18n.T("setting.language"),
        description: I18n.T("setting.languageDescription"),
        keywords: "tts language voices filter",
        render: (view) => {
            const list = voiceList !== null && voices.Version() > 0 ? voiceList : [];
            const current = settings().language;
            const codes = machine.languagesIn(list);
            if (current !== "" && codes.indexOf(current) === -1) codes.push(current);
            const options = [{ value: "", label: I18n.T("setting.languageAll") }];
            for (const code of codes) options.push({ value: code, label: code });
            return ui.select({
                key: "tts-language-select",
                w: 260,
                options: options,
                value: current,
                onChange: view.Handler((event) => setLanguage(event.value)),
            });
        },
    });

    config.Changed.Connect(() => changed.Fire());
    ctx.Disposing.Connect(() => Audio.StopSpeaking());

    // The voice list fills the setting's dropdown; loading it once here is enough.
    task.spawn(loadVoices);
});
