import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { exitTranscript } from "../../src/util/exit-transcript"
import type { AssistantMessage, Part, UserMessage } from "@opencode-ai/sdk/v2"

const userInfo: UserMessage = {
  id: "msg_user",
  sessionID: "ses_123",
  role: "user",
  agent: "build",
  model: { providerID: "anthropic", modelID: "claude-sonnet-4-20250514" },
  time: { created: 1000000 },
}

const assistantInfo: AssistantMessage = {
  id: "msg_assistant",
  sessionID: "ses_123",
  role: "assistant",
  agent: "build",
  modelID: "claude-sonnet-4-20250514",
  providerID: "anthropic",
  mode: "",
  parentID: "msg_user",
  path: { cwd: "/test", root: "/test" },
  cost: 0.001,
  tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1000000, completed: 1005400 },
}

function textPart(messageID: string, text: string, synthetic?: boolean): Part {
  return { id: `part_${text.slice(0, 8)}`, sessionID: "ses_123", messageID, type: "text", text, synthetic }
}

const testColors = {
  text: RGBA.fromInts(1, 2, 3),
  textMuted: RGBA.fromInts(4, 5, 6),
  error: RGBA.fromInts(7, 8, 9),
  markdownHeading: RGBA.fromInts(10, 11, 12),
  markdownStrong: RGBA.fromInts(13, 14, 15),
  markdownEmph: RGBA.fromInts(16, 17, 18),
  markdownCode: RGBA.fromInts(19, 20, 21),
  markdownListItem: RGBA.fromInts(22, 23, 24),
  markdownBlockQuote: RGBA.fromInts(25, 26, 27),
  markdownLink: RGBA.fromInts(28, 29, 30),
}

function toolPart(tool: string, input: Record<string, unknown>): Part {
  return {
    id: `part_${tool}`,
    sessionID: "ses_123",
    messageID: "msg_assistant",
    type: "tool",
    callID: `call_${tool}`,
    tool,
    state: {
      status: "completed",
      input,
      output: "ignored output",
      title: tool,
      metadata: {},
      time: { start: 1000, end: 1100 },
    },
  }
}

describe("exitTranscript", () => {
  test("returns empty string for no messages", () => {
    expect(exitTranscript({ messages: [] })).toBe("")
  })

  test("prefixes user text and indents continuation lines", () => {
    const result = exitTranscript({
      messages: [{ info: userInfo, parts: [textPart("msg_user", "fix the bug\nin the scroll code")] }],
    })
    expect(Bun.stripANSI(result)).toBe("> fix the bug\n  in the scroll code")
    expect(result).toContain("\x1b[90m>")
  })

  test("renders assistant text plain and tool calls as dim one-liners", () => {
    const result = exitTranscript({
      messages: [
        { info: userInfo, parts: [textPart("msg_user", "run the tests")] },
        {
          info: assistantInfo,
          parts: [
            toolPart("bash", { command: "bun test" }),
            toolPart("read", { filePath: "/test/src/foo.ts" }),
            textPart("msg_assistant", "All tests pass."),
          ],
        },
      ],
      formatPath: (value) => value?.replace("/test/", "") ?? "",
    })
    const plain = Bun.stripANSI(result)
    expect(plain).toBe("> run the tests\n\n⏺ Bash(bun test)\n⏺ Read(src/foo.ts)\n\nAll tests pass.")
    expect(result).toContain("\x1b[90m⏺ Bash(bun test)\x1b[0m")
  })

  test("falls back to first string input for unknown tools and bare name without input", () => {
    const result = exitTranscript({
      messages: [
        {
          info: assistantInfo,
          parts: [toolPart("mystery", { target: "thing", count: 3 }), toolPart("todowrite", { count: 2 })],
        },
      ],
    })
    expect(Bun.stripANSI(result)).toBe("⏺ Mystery(thing)\n⏺ Todowrite")
  })

  test("collapses newlines and truncates long tool arguments", () => {
    const result = exitTranscript({
      messages: [{ info: assistantInfo, parts: [toolPart("bash", { command: `echo a\necho ${"b".repeat(200)}` })] }],
    })
    const plain = Bun.stripANSI(result)
    expect(plain).not.toContain("\n")
    expect(plain.length).toBeLessThan(140)
    expect(plain).toContain("echo a echo b")
  })

  test("paints theme colors when provided", () => {
    const errorTool: Part = {
      id: "part_err",
      sessionID: "ses_123",
      messageID: "msg_assistant",
      type: "tool",
      callID: "call_err",
      tool: "bash",
      state: { status: "error", input: { command: "boom" }, error: "failed", time: { start: 1, end: 2 } },
    }
    const result = exitTranscript({
      messages: [
        { info: userInfo, parts: [textPart("msg_user", "hi")] },
        {
          info: assistantInfo,
          parts: [toolPart("bash", { command: "bun test" }), errorTool, textPart("msg_assistant", "Done.")],
        },
      ],
      colors: testColors,
    })
    expect(result).toContain("\x1b[38;2;1;2;3mhi\x1b[0m")
    expect(result).toContain("\x1b[38;2;1;2;3mDone.\x1b[0m")
    expect(result).toContain("\x1b[38;2;4;5;6m⏺ Bash(bun test)\x1b[0m")
    expect(result).toContain("\x1b[38;2;7;8;9m⏺ Bash(boom)\x1b[0m")
    expect(result).toContain("\x1b[38;2;4;5;6m>\x1b[0m")
    expect(result).not.toContain("\x1b[90m")
  })

  test("styles assistant markdown like the session", () => {
    const markdown = [
      "## Working agreements",
      "",
      "- Tests run from `packages/tui` and **never** from root.",
      "",
      "```ts",
      "const x = 1",
      "```",
      "",
      "See [the docs](https://example.com) for *details*.",
    ].join("\n")
    const result = exitTranscript({
      messages: [{ info: assistantInfo, parts: [textPart("msg_assistant", markdown)] }],
      colors: testColors,
    })
    expect(result).toContain("\x1b[1m\x1b[38;2;10;11;12m## Working agreements\x1b[0m")
    expect(result).toContain("\x1b[38;2;22;23;24m- \x1b[0m")
    expect(result).toContain("\x1b[38;2;19;20;21m`packages/tui`\x1b[0m")
    expect(result).toContain("\x1b[1m\x1b[38;2;13;14;15mnever\x1b[0m")
    expect(result).toContain("\x1b[38;2;19;20;21m```ts\x1b[0m")
    expect(result).toContain("\x1b[38;2;19;20;21mconst x = 1\x1b[0m")
    expect(result).toContain("\x1b[4m\x1b[38;2;28;29;30mthe docs\x1b[0m")
    expect(result).toContain("(https://example.com)")
    expect(result).toContain("\x1b[3m\x1b[38;2;16;17;18mdetails\x1b[0m")
    expect(Bun.stripANSI(result)).toContain("- Tests run from `packages/tui` and never from root.")
  })

  test("skips reasoning, synthetic, and other part types", () => {
    const reasoning: Part = {
      id: "part_r",
      sessionID: "ses_123",
      messageID: "msg_assistant",
      type: "reasoning",
      text: "thinking hard",
      time: { start: 1000 },
    }
    const result = exitTranscript({
      messages: [
        {
          info: assistantInfo,
          parts: [reasoning, textPart("msg_assistant", "synthetic note", true), textPart("msg_assistant", "Done.")],
        },
      ],
    })
    expect(Bun.stripANSI(result)).toBe("Done.")
  })
})
