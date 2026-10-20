export type Part = {
  readonly type: string
  readonly text?: string
}

export type Message = {
  readonly type: string
  readonly content?: readonly Part[]
}

/**
 * The report is the last assistant message with text inside the last turn.
 * Walking backwards stops at the user message that opened the turn.
 */
export function selectReport(messages: readonly Message[]): string | undefined {
  let report: string | undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.type === "user") return report
    if (message.type !== "assistant" || report !== undefined) continue
    const text = (message.content ?? [])
      .filter((part): part is Part & { text: string } => part.type === "text" && Boolean(part.text?.trim()))
      .map((part) => part.text.trim())
      .join("\n\n")
    if (text) report = text
  }
  return undefined
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const HORIZONTAL_RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/

function isTableSeparator(line: string): boolean {
  if (!line.includes("|")) return false
  return line.replace(/^\||\|$/g, "").split("|").every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell))
}

/**
 * Turns the report markdown into the text that will be spoken.
 * Line based: fenced blocks are dropped, tables lose their separator row,
 * and inline marks are removed while words and accents are preserved.
 */
export function flattenMarkdown(markdown: string): string {
  const lines: string[] = []
  let fence: { char: string; length: number } | undefined

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = FENCE.exec(line)
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.length) fence = undefined
      continue
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length }
      continue
    }

    const trimmed = line.trim()
    if (isTableSeparator(trimmed)) continue
    // shortcut: a line containing a pipe is treated as a table row; upgrade to block detection if prose with pipes appears.
    if (trimmed.includes("|")) {
      const cells = trimmed
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => flattenInline(cell))
        .filter(Boolean)
      if (cells.length > 0) lines.push(cells.join(", "))
      continue
    }
    if (HORIZONTAL_RULE.test(trimmed)) continue

    const plain = flattenInline(
      trimmed
        .replace(/^\s{0,3}(?:>\s?)+/, "")
        .replace(/^\s{0,3}#{1,6}(?:\s+|$)/, "")
        .replace(/^\s*[-*+]\s+/, "")
        .replace(/^\s*\d+[.)]\s+/, ""),
    )
    if (plain) lines.push(plain)
  }

  return lines.join("\n")
}

function flattenInline(value: string): string {
  return value
    .replace(/<!--.*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/`+([^`]*?)`+/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|[^\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/gu, "$1$2")
    .replace(/[ \t]+/g, " ")
    .trim()
}
