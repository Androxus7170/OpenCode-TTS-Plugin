// The playback state. The host cannot pause speech, only stop it, so a pause stops the
// utterance and keeps the fragment it was on; resuming speaks that fragment again.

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

/** A pause keeps the session and its fragments; the current one plays again on resume. */
function pause(state) {
    if (state.state === "speaking") state.state = "paused";
}

function resume(state) {
    if (state.state === "paused") state.state = "speaking";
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

/** What the pill and the menu show for `sessionId`: null when nothing of its own plays. */
function view(state, sessionId) {
    if (state.sessionId !== sessionId || state.state === "idle") return null;
    return { state: state.state, index: state.index, count: state.fragments.length };
}

/** Whether the message `messageId` of `sessionId` is the one paused now. */
function isPausedMessage(state, sessionId, messageId) {
    return state.state === "paused" && state.sessionId === sessionId && state.messageId === messageId;
}

/** Whether the message `messageId` of `sessionId` is the one speaking now. */
function isSpeakingMessage(state, sessionId, messageId) {
    return state.state === "speaking" && state.sessionId === sessionId && state.messageId === messageId;
}

module.exports = { MIN_RATE, MAX_RATE, DEFAULT_RATE, RATE_STEP, stepRate, normalizeConfig, create, start, stop, pause, resume, advance, view, isSpeakingMessage, isPausedMessage };