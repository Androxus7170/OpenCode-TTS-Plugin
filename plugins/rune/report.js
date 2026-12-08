// The report is the last assistant message with text in the last turn; only its text parts
// are read, never reasoning, tools or code blocks.

function textOf(message) {
    const parts = Array.isArray(message.content) ? message.content : [];
    const texts = [];
    for (const part of parts) {
        if (part !== null && typeof part === "object" && part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") {
            texts.push(part.text.trim());
        }
    }
    return texts.join("\n\n");
}

/**
 * The messages in the order they happened: by creation time, then id. The server answers a
 * `desc` page newest first, and a steered prompt keeps the id it was sent with, so neither the
 * list order nor the ids alone say which message came last. This is the order the host sorts by.
 */
function chronological(messages) {
    const created = (message) => {
        const time = message.time;
        const value = time !== null && typeof time === "object" ? time.created : undefined;
        return typeof value === "number" && isFinite(value) ? value : 0;
    };
    return messages.slice().sort((a, b) => created(a) - created(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The report of the last turn: walking back from the end, the first assistant message with text. */
function selectReport(unsorted) {
    const messages = chronological(unsorted);
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.type === "user" || message.type === "shell") return null;
        if (message.type === "assistant") {
            const text = textOf(message);
            if (text !== "") return text;
        }
    }
    return null;
}

/**
 * The report of the turn that holds `messageId`: the last assistant message with text before the
 * next user message. The host names a turn by its first assistant step, which is usually the
 * "let me check..." line, so the anchor only locates the turn; its report is the last text in it.
 */
function turnReport(unsorted, messageId) {
    const messages = chronological(unsorted);
    let start = -1;
    for (let i = 0; i < messages.length; i++) {
        if (messages[i].id === messageId) {
            start = i;
            break;
        }
    }
    if (start === -1) return null;
    let report = null;
    for (let i = start; i < messages.length; i++) {
        const message = messages[i];
        if (message.type === "user" || message.type === "shell") break;
        if (message.type === "assistant") {
            const text = textOf(message);
            if (text !== "") report = text;
        }
    }
    return report;
}

const FENCE = /^(`{3,}|~{3,})/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

function isSeparator(line) {
    return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{0,3}:?\s*\|?\s*$/.test(line);
}

function inline(value) {
    return value
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<\/?[a-zA-Z][^>]*>/g, "")
        .replace(/\x60+([^\x60]*?)\x60+/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/~~([^~]+)~~/g, "$1")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/(^|[^A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g, "$1$2")
        .replace(/[ \t]+/g, " ")
        .trim();
}

/** Prose the voice can read: fenced code and rules dropped, tables flattened, marks removed. */
function flatten(markdown) {
    const lines = [];
    let fence = null;
    const rows = markdown.replace(/\r\n?/g, "\n").split("\n");
    for (const row of rows) {
        const opening = FENCE.exec(row);
        if (fence !== null) {
            if (opening !== null && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
            continue;
        }
        if (opening !== null) {
            fence = opening[1];
            continue;
        }
        const trimmed = row.trim();
        if (isSeparator(trimmed) || RULE.test(trimmed)) continue;
        if (trimmed.indexOf("|") !== -1) {
            const cells = [];
            const parts = trimmed.replace(/^\||\|$/g, "").split("|");
            for (const cell of parts) {
                const text = inline(cell);
                if (text !== "") cells.push(text);
            }
            if (cells.length > 0) lines.push(cells.join(", "));
            continue;
        }
        const text = inline(
            trimmed
                .replace(/^(\s*>\s?)+/, "")
                .replace(/^#{1,6}(\s+|$)/, "")
                .replace(/^[-*+]\s+/, "")
                .replace(/^\d+[.)]\s+/, "")
        );
        if (text !== "") lines.push(text);
    }
    return lines.join("\n");
}

module.exports = { selectReport, turnReport, flatten };
