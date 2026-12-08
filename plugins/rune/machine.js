// The playback state. The host cannot pause speech, only stop it, so Read becomes Stop while it
// speaks and nothing keeps a place to come back to.

const MIN_RATE = 0.75;
const MAX_RATE = 4;
const DEFAULT_RATE = 2;
const RATE_STEP = 0.25;

/** One step up or down from `rate`, kept inside the range. */
function stepRate(rate, delta) {
    return Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round((rate + delta) * 100) / 100));
}

/** The effective settings: saved values where valid, defaults elsewhere. */
function normalizeConfig(raw) {
    const saved = raw !== null && typeof raw === "object" ? raw : {};
    const voice = typeof saved.voice === "string" ? saved.voice : "";
    const language = typeof saved.language === "string" && /^[a-z]{2,3}$/.test(saved.language) ? saved.language : "";
    return {
        rate: typeof saved.rate === "number" && isFinite(saved.rate) ? Math.min(MAX_RATE, Math.max(MIN_RATE, saved.rate)) : DEFAULT_RATE,
        voice: voice.length <= 120 ? voice : "",
        language: language,
    };
}

/** The base language of a tag such as "es-419": "es"; "" when it is not a language tag. */
function baseLanguage(tag) {
    const text = tag === null || tag === undefined ? "" : String(tag);
    const match = /^([a-z]{2,3})(?:-[a-z0-9]{1,8})*$/i.exec(text.trim().replace("_", "-"));
    return match === null ? "" : match[1].toLowerCase();
}

/** The voices whose language is `language`, matched by base tag; no language means every voice. */
function voicesIn(voices, language) {
    const list = Array.isArray(voices) ? voices : [];
    const want = baseLanguage(language);
    if (want === "") return list;
    return list.filter((voice) => voice !== null && typeof voice === "object" && baseLanguage(voice.locale) === want);
}

/** `voicesIn`, but a language with no voices falls back to the whole list instead of emptying it. */
function filterVoices(voices, language) {
    const list = Array.isArray(voices) ? voices : [];
    const matched = voicesIn(list, language);
    return matched.length === 0 ? list : matched;
}

/** The host takes the id from the last column of `--voices`, which is not the voice when the
 *  line lists other languages: those arrive with a number or a parenthesis instead of a path. */
function brokenVoiceId(id) {
    return typeof id !== "string" || id === "" || /^[0-9]/.test(id) || id.charAt(0) === "(";
}

/** The file token of a mangled name ("... roa/es-419 (es-mx") is the real voice id. */
function repairVoice(voice) {
    if (voice === null || typeof voice !== "object") return null;
    if (!brokenVoiceId(voice.id)) return voice;
    const name = typeof voice.name === "string" ? voice.name : "";
    const tokens = name.split(" ");
    const file = tokens.find((token) => token.indexOf("/") !== -1);
    if (file === undefined) return null;
    const label = tokens.slice(0, tokens.indexOf(file)).join(" ").trim();
    return { id: file, name: label === "" ? file : label, locale: typeof voice.locale === "string" ? voice.locale : "" };
}

/** The list the host returns with the broken ids repaired and the unrepairable voices dropped. */
function repairVoices(voices) {
    const out = [];
    for (const voice of Array.isArray(voices) ? voices : []) {
        const fixed = repairVoice(voice);
        if (fixed !== null) out.push(fixed);
    }
    return out;
}

/** Whether the host takes `value` as a voice id: it rejects path separators, traversal and
 *  control characters, and completes SpeakAsync with false instead of spawning anything. */
function safeVoiceId(value) {
    if (typeof value !== "string") return false;
    const text = value.trim();
    return (
        text !== "" &&
        text.length <= 128 &&
        text.charAt(0) !== "-" &&
        text.indexOf("..") === -1 &&
        !/[\/\\?\r\n]/.test(text) &&
        !/[\u0000-\u001f]/.test(text)
    );
}

/** The id to send: espeak names arrive as "roa/es" and the host rejects the slash, so the file
 *  name on its own ("es", "es-419", "chr") goes instead; the locale is only the last resort. */
function speakId(voice) {
    if (voice === null || typeof voice !== "object") return "";
    const id = typeof voice.id === "string" ? voice.id.trim() : "";
    const cut = id.lastIndexOf("/");
    const name = cut === -1 ? id : id.slice(cut + 1);
    if (safeVoiceId(name)) return name;
    const locale = typeof voice.locale === "string" ? voice.locale.trim() : "";
    return safeVoiceId(locale) ? locale : "";
}

/** The voice to keep among the ones `language` leaves: `voice` when it is in that list, else the
 *  system default (""). A language with no voices keeps the whole list, so the voice survives. */
function keptVoice(voices, language, voice) {
    return filterVoices(voices, language).some((candidate) => candidate !== null && typeof candidate === "object" && candidate.id === voice) ? voice : "";
}

/** The base languages present in `voices`, sorted, for the language picker. */
function languagesIn(voices) {
    const seen = new Set();
    for (const voice of Array.isArray(voices) ? voices : []) {
        const base = voice !== null && typeof voice === "object" ? baseLanguage(voice.locale) : "";
        if (base !== "") seen.add(base);
    }
    return [...seen].sort();
}

function create() {
    return { state: "idle", sessionId: null, messageId: null, fragments: [], index: 0 };
}

/** Speaks `fragments` of `sessionId` from the start, replacing what played before. */
function start(state, sessionId, messageId, fragments) {
    state.state = fragments.length === 0 ? "idle" : "speaking";
    state.sessionId = fragments.length === 0 ? null : sessionId;
    state.messageId = messageId || null;
    state.fragments = fragments;
    state.index = 0;
}

function stop(state) {
    state.state = "idle";
    state.sessionId = null;
    state.messageId = null;
    state.fragments = [];
    state.index = 0;
}

/** Moves to the next fragment; false once the report has ended, which stops playback. */
function advance(state) {
    if (state.state !== "speaking") return false;
    state.index += 1;
    if (state.index >= state.fragments.length) {
        stop(state);
        return false;
    }
    return true;
}

/** Whether the message `messageId` of `sessionId` is the one speaking now. */
function isSpeakingMessage(state, sessionId, messageId) {
    return state.state === "speaking" && state.sessionId === sessionId && state.messageId === messageId;
}

module.exports = { MIN_RATE, MAX_RATE, DEFAULT_RATE, RATE_STEP, stepRate, normalizeConfig, baseLanguage, voicesIn, filterVoices, languagesIn, repairVoice, repairVoices, safeVoiceId, speakId, keptVoice, create, start, stop, advance, isSpeakingMessage };