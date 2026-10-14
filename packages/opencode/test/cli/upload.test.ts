import { describe, expect, test } from "bun:test"
import { pasteBackAction } from "../../src/cli/cmd/sso-prompt"

// The paste-back prompt overloads one field: it takes the SSO callback code
// AND the "c" copy shortcut. These pin that the overload can never swallow a
// real code (or stop recognizing the shortcut).
describe("pasteBackAction", () => {
  test('"c" in any case, with surrounding space, copies', () => {
    expect(pasteBackAction("c")).toBe("copy")
    expect(pasteBackAction("C")).toBe("copy")
    expect(pasteBackAction("  c  ")).toBe("copy")
  })

  test("blank input re-prompts instead of submitting", () => {
    expect(pasteBackAction("")).toBe("ignore")
    expect(pasteBackAction("   ")).toBe("ignore")
  })

  test("a real callback code submits, including ones that start with c", () => {
    expect(pasteBackAction("abc123")).toBe("submit")
    expect(pasteBackAction("c0de-f00d-1234")).toBe("submit")
    expect(pasteBackAction("cc")).toBe("submit")
  })
})
