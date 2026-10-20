export const MAX_FRAGMENT = 180

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" })
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/**
 * Splits the text into fragments the Google endpoint accepts.
 * Sentences are grouped up to `limit`; a longer sentence is split by words
 * and a longer word is split by graphemes, so no text is lost.
 */
export function splitFragments(text: string, limit = MAX_FRAGMENT): string[] {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (!normalized) return []

  const fragments: string[] = []
  let current = ""

  for (const { segment } of sentences.segment(normalized)) {
    const sentence = segment.trim()
    if (!sentence) continue

    if (current && current.length + 1 + sentence.length <= limit) {
      current += ` ${sentence}`
      continue
    }
    if (current) {
      fragments.push(current)
      current = ""
    }
    current = sentence.length <= limit ? sentence : splitLongSentence(sentence, limit, fragments)
  }

  if (current) fragments.push(current)
  return fragments
}

/** Pushes every fragment but the trailing remainder, which the caller may still grow. */
function splitLongSentence(sentence: string, limit: number, fragments: string[]): string {
  let current = ""

  for (const word of sentence.split(" ")) {
    if (current && current.length + 1 + word.length <= limit) {
      current += ` ${word}`
      continue
    }
    if (current) {
      fragments.push(current)
      current = ""
    }
    if (word.length <= limit) {
      current = word
      continue
    }
    const pieces = splitWord(word, limit)
    fragments.push(...pieces.slice(0, -1))
    current = pieces.at(-1) ?? ""
  }

  return current
}

function splitWord(word: string, limit: number): string[] {
  const pieces: string[] = []
  let current = ""

  for (const { segment } of graphemes.segment(word)) {
    if (current && current.length + segment.length > limit) {
      pieces.push(current)
      current = segment
      continue
    }
    current += segment
  }

  if (current) pieces.push(current)
  return pieces
}
