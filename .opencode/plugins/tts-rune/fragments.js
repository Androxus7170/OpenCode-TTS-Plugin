// The host speaks at most 32 KiB at once and can only be stopped between utterances, so the
// report is read in sentence-sized fragments.

const MAX = 200;

/** Splits `text` into fragments of at most `limit` characters, cut at sentence ends, then words. */
function split(text, limit) {
    const max = limit || MAX;
    const out = [];
    for (const paragraph of text.split("\n")) {
        const normalized = paragraph.replace(/\s+/g, " ").trim();
        if (normalized === "") continue;
        const sentences = normalized.split(/(?<=[.!?…。？！])\s+/);
        let current = "";
        for (const sentence of sentences) {
            const pieces = sentence.length > max ? byWords(sentence, max) : [sentence];
            for (const piece of pieces) {
                if (current !== "" && current.length + 1 + piece.length <= max) {
                    current += " " + piece;
                } else {
                    if (current !== "") out.push(current);
                    current = piece;
                }
            }
        }
        if (current !== "") out.push(current);
    }
    return out;
}

function byWords(sentence, max) {
    const out = [];
    let current = "";
    for (const word of sentence.split(" ")) {
        if (current !== "" && current.length + 1 + word.length <= max) {
            current += " " + word;
        } else {
            if (current !== "") out.push(current);
            current = "";
            // A word longer than the limit is cut where it must be.
            for (let i = 0; i < word.length; i += max) out.push(word.slice(i, i + max));
        }
    }
    if (current !== "") out.push(current);
    return out;
}

module.exports = { split, MAX };
