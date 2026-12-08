// TTS: reads a session's assistant report aloud with the system voice. A Read button under each
// assistant turn reads that turn, pauses it, and resumes it; Stop ends the reading. The host owns
// the voice: `Audio.SpeakAsync` speaks one fragment at a time, because speech can be stopped but
// not paused.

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
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Toast = ctx.GetService("Toast");
    const Store = ctx.GetService("Store");

    const config = Store.Value("config", { rate: machine.DEFAULT_RATE, voice: "", language: "" });
    const settings = () => machine.normalizeConfig(config.Get());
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
        if (s.voice !== "") opts.voice = s.voice;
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
    // that this loop is still the active one: a pause or stop during the utterance ended it.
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

    function pause() {
        if (state.state !== "speaking") return;
        token += 1;
        machine.pause(state);
        Audio.StopSpeaking();
        notify();
    }

    function resume() {
        if (state.state !== "paused") return;
        machine.resume(state);
        notify();
        task.spawn(run, ++token);
    }

    function readLast(sessionId) {
        const res = Server.Resource(messagesPath(sessionId), 0);
        const text = report.selectReport(messagesOf(res));
        if (text === null) {
            Toast.Info(I18n.T("nothing"));
            return;
        }
        startPlayback(sessionId, null, text);
    }

    // The pill and the play command: pause what speaks, resume what is paused, or read the last report.
    function toggle(sessionId) {
        if (state.state === "speaking") {
            pause();
        } else if (state.state === "paused" && state.sessionId === sessionId) {
            resume();
        } else {
            readLast(sessionId);
        }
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

    function voiceOptions() {
        const options = [{ value: "", label: I18n.T("setting.voiceSystem") }];
        for (const voice of voiceList !== null && voices.Version() > 0 ? voiceList : []) {
            options.push({ value: voice.id, label: `${voice.name} (${voice.locale})` });
        }
        return options;
    }

    function setVoice(value) {
        config.Set({ ...settings(), voice: typeof value === "string" ? value : "" });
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
            voiceList = await Audio.VoicesAsync();
        } catch (error) {
            Toast.Error(I18n.T("voicesFailed"), String(error));
            return;
        }
        voices.Fire();
    }

    const sessionCommand = (id, title, slash, run, enabled) =>
        ctx.AddCommand({ id: id, title: title, section: "session", slash: { name: slash }, requiresSession: true, enabled: enabled, run: run });

    sessionCommand("play", I18n.T("command.play"), "tts-play", () => {
        const session = Sessions.Routed();
        if (session !== null) toggle(session.id);
    });
    sessionCommand("pause", I18n.T("command.pause"), "tts-pause", pause, () => state.state === "speaking");
    sessionCommand("stop", I18n.T("command.stop"), "tts-stop", () => {
        if (state.state !== "idle") stopAll();
    }, () => state.state !== "idle");

    // One row under each reply, beside the host's Copy button: Read (Pause while this reply
    // reads), then Stop, which shows only while something reads.
    ctx.AddSlot({
        id: "read",
        at: "session.message.footer",
        render: (view, props) => {
            const sid = props.sessionId;
            const mid = props.messageId;
            if (sid === undefined || mid === undefined) return null;
            return view.Memo(`tts-read-${sid}:${mid}`, `${changed.Version()}:${voices.Version()}:${I18n.Locale().id}`, () => {
                const reading = machine.isSpeakingMessage(state, sid, mid);
                const resumable = machine.isPausedMessage(state, sid, mid);
                const children = [];
                if (reading) {
                    children.push(
                        ui.iconButton(READ_BUTTON, {
                            key: `tts-pause-${mid}`,
                            icon: "pause",
                            label: I18n.T("action.pause"),
                            help: I18n.T("action.pause"),
                            onPress: view.Handler(pause),
                        })
                    );
                } else {
                    children.push(
                        ui.iconButton(READ_BUTTON, {
                            key: `tts-read-${mid}`,
                            icon: "play",
                            label: I18n.T("action.read"),
                            help: I18n.T("action.read"),
                            onPress: view.Handler(resumable ? resume : () => readMessage(sid, mid)),
                        })
                    );
                }
                if (state.state !== "idle") {
                    children.push(
                        ui.iconButton(READ_BUTTON, {
                            key: `tts-stop-${mid}`,
                            icon: "stop",
                            label: I18n.T("action.stop"),
                            help: I18n.T("action.stop"),
                            onPress: view.Handler(stopAll),
                        })
                    );
                }
                return ui.row({ key: "tts-actions", gap: 8, align: "center" }, [
                    ...children,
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
            const list = voices.Version() > 0 && voiceList !== null ? voiceList : [];
            const options = [{ value: "", label: I18n.T("setting.voiceSystem") }];
            for (const voice of list) {
                options.push({ value: voice.id, label: `${voice.name} (${voice.locale})` });
            }
            return ui.col({ key: "tts-voice-setting", w: "full", gap: 6 }, [
                ui.text(I18n.T("setting.voiceHint"), MUTED),
                ui.select({
                    key: "tts-voice-select",
                    w: 260,
                    options: options,
                    value: current.voice,
                    placeholder: I18n.T("setting.voiceSystem"),
                    onChange: view.Handler((event) => config.Set({ ...current, voice: typeof event.value === "string" ? event.value : "" })),
                }),
            ]);
        },
    });

    config.Changed.Connect(() => changed.Fire());
    ctx.Disposing.Connect(() => Audio.StopSpeaking());

    // The voice list fills the setting's dropdown; loading it once here is enough.
    task.spawn(loadVoices);
});
