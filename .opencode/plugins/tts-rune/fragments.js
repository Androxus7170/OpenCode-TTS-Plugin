// Each utterance starts a new speech process, which costs about 0.7 s of silence before the
// first word, so the whole report goes in one utterance. Only text over the limit is split, and
// then between sentences.
//
// The limit is bytes, not characters: the host caps a call at 32 KiB of UTF-8 and an accented
// character takes two bytes, so counting characters would overrun the cap in Spanish.

const MAX = 32 * 1024;

/** UTF-8 length of `text`, without allocating the encoded text. */
function bytes(text) {
    let total = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        total += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdbff ? 4 : 3;
        // A surrogate pair encodes one code point in four bytes; skip its low half.
        if (code >= 0xd800 && code <= 0xdbff) i++;
    }
    return total;
}

/** Packs `text` into fragments of at most `limit` bytes: whole paragraphs while they fit. */
function split(text, limit) {
    const max = limit || MAX;
    const out = [];
    let current = "";
    let size = 0;
    const flush = () => {
        if (current !== "") out.push(current);
        current = "";
        size = 0;
    };
    for (const paragraph of text.split("\n")) {
        const normalized = paragraph.replace(/\s+/g, " ").trim();
        if (normalized === "") continue;
        // A newline inside one utterance is a short pause, not a new speech process.
        const added = (current === "" ? 0 : 1) + bytes(normalized);
        if (size + added <= max) {
            current = current === "" ? normalized : current + "\n" + normalized;
            size += added;
            continue;
        }
        flush();
        if (bytes(normalized) <= max) {
            current = normalized;
            size = bytes(normalized);
            continue;
        }
        for (const piece of bySentences(normalized, max)) out.push(piece);
    }
    flush();
    return out;
}

function bySentences(paragraph, max) {
    const out = [];
    let current = "";
    for (const sentence of paragraph.split(/(?<=[.!?…。？！])\s+/)) {
        const pieces = bytes(sentence) > max ? byWords(sentence, max) : [sentence];
        for (const piece of pieces) {
            const added = (current === "" ? 0 : 1) + bytes(piece);
            if (current !== "" && bytes(current) + added <= max) {
                current += " " + piece;
            } else {
                if (current !== "") out.push(current);
                current = piece;
            }
        }
    }
    if (current !== "") out.push(current);
    return out;
}

function byWords(sentence, max) {
    const out = [];
    let current = "";
    for (const word of sentence.split(" ")) {
        if (current !== "" && bytes(current) + 1 + bytes(word) <= max) {
            current += " " + word;
        } else {
            if (current !== "") out.push(current);
            current = "";
            // A word longer than the limit is cut where it must be.
            let cut = "";
            for (const char of word) {
                if (bytes(cut + char) > max) {
                    out.push(cut);
                    cut = char;
                } else {
                    cut += char;
                }
            }
            current = cut;
        }
    }
    if (current !== "") out.push(current);
    return out;
}

module.exports = { split, bytes, MAX };
