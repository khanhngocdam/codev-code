import type { RGBA } from "@opentui/core"
import type { ToolPart } from "@opencode-ai/sdk/v2"
import { Locale } from "./locale"
import type { MessageWithParts } from "./transcript"

const reset = "\x1b[0m"
const dim = "\x1b[90m"
const bold = "\x1b[1m"
const italic = "\x1b[3m"
const underline = "\x1b[4m"

export type ExitTranscriptColors = {
  text: RGBA
  textMuted: RGBA
  error: RGBA
  markdownHeading: RGBA
  markdownStrong: RGBA
  markdownEmph: RGBA
  markdownCode: RGBA
  markdownListItem: RGBA
  markdownBlockQuote: RGBA
  markdownLink: RGBA
}

const PRIMARY_INPUT: Record<string, string> = {
  bash: "command",
  read: "filePath",
  write: "filePath",
  edit: "filePath",
  glob: "pattern",
  grep: "pattern",
  webfetch: "url",
  websearch: "query",
  task: "description",
  skill: "name",
}

const PATH_TOOLS = new Set(["read", "write", "edit"])

export function exitTranscript(input: {
  messages: MessageWithParts[]
  formatPath?: (value?: string) => string
  colors?: ExitTranscriptColors
}): string {
  const text = fg(input.colors?.text)
  const muted = input.colors ? fg(input.colors.textMuted) : dim
  const blocks = input.messages.flatMap((msg) =>
    msg.parts.flatMap((part) => {
      if (part.type === "text" && !part.synthetic && part.text.trim()) {
        if (msg.info.role === "user") return [{ tool: false, content: userBlock(part.text, text, muted) }]
        if (input.colors) return [{ tool: false, content: markdownBlock(part.text.trim(), input.colors) }]
        return [{ tool: false, content: part.text.trim() }]
      }
      if (part.type === "tool") {
        const color = part.state.status === "error" && input.colors ? fg(input.colors.error) : muted
        return [{ tool: true, content: toolLine(part, color, input.formatPath) }]
      }
      return []
    }),
  )
  return blocks
    .map((block, index) => {
      if (index === 0) return block.content
      const separator = block.tool && blocks[index - 1].tool ? "\n" : "\n\n"
      return separator + block.content
    })
    .join("")
}

function fg(color?: RGBA) {
  if (!color) return ""
  const [r, g, b] = color.toInts()
  return `\x1b[38;2;${r};${g};${b}m`
}

function paint(value: string, color: string) {
  if (!color) return value
  return `${color}${value}${reset}`
}

function userBlock(value: string, text: string, muted: string) {
  const lines = value.trim().split("\n")
  return [`${muted}>${reset} ${paint(lines[0], text)}`, ...lines.slice(1).map((line) => `  ${paint(line, text)}`)].join(
    "\n",
  )
}

// Line-based approximation of the session's <markdown> renderable, using the
// same theme colors its tree-sitter SyntaxStyle assigns to markup tokens.
function markdownBlock(value: string, colors: ExitTranscriptColors) {
  const base = fg(colors.text)
  const code = fg(colors.markdownCode)
  let fenced = false
  return value
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced
        return paint(line, code)
      }
      if (fenced) return paint(line, code)
      if (/^#{1,6}\s/.test(line)) return `${bold}${fg(colors.markdownHeading)}${line}${reset}`
      if (/^\s*>\s?/.test(line)) return `${italic}${fg(colors.markdownBlockQuote)}${line}${reset}`
      const bullet = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s/)
      if (bullet)
        return `${fg(colors.markdownListItem)}${line.slice(0, bullet[0].length)}${reset}${base}${inlineMarkdown(line.slice(bullet[0].length), colors, base)}${reset}`
      return `${base}${inlineMarkdown(line, colors, base)}${reset}`
    })
    .join("\n")
}

function inlineMarkdown(value: string, colors: ExitTranscriptColors, base: string) {
  return value
    .split(/(`[^`]+`)/)
    .map((segment) => {
      if (segment.startsWith("`") && segment.endsWith("`") && segment.length > 2)
        return `${fg(colors.markdownCode)}${segment}${reset}${base}`
      return segment
        .replace(/\*\*([^*]+)\*\*/g, `${bold}${fg(colors.markdownStrong)}$1${reset}${base}`)
        .replace(/(?<![*\w])\*([^*\s][^*]*)\*(?!\*)/g, `${italic}${fg(colors.markdownEmph)}$1${reset}${base}`)
        .replace(
          /\[([^\]]+)\]\(([^)\s]+)\)/g,
          `${underline}${fg(colors.markdownLink)}$1${reset}${base} ${fg(colors.textMuted)}($2)${reset}${base}`,
        )
    })
    .join("")
}

function toolLine(part: ToolPart, color: string, formatPath?: (value?: string) => string) {
  const name = Locale.titlecase(part.tool)
  const arg = toolArgument(part, formatPath)
  if (!arg) return `${color}⏺ ${name}${reset}`
  return `${color}⏺ ${name}(${Locale.truncate(arg.replaceAll("\n", " "), 120)})${reset}`
}

function toolArgument(part: ToolPart, formatPath?: (value?: string) => string) {
  const raw = part.state.input
  if (!raw || typeof raw !== "object") return undefined
  const record = raw as Record<string, unknown>
  const key = PRIMARY_INPUT[part.tool]
  const primary = key ? record[key] : undefined
  const value = typeof primary === "string" ? primary : Object.values(record).find((entry) => typeof entry === "string")
  if (typeof value !== "string" || !value) return undefined
  if (PATH_TOOLS.has(part.tool) && formatPath) return formatPath(value)
  return value
}
