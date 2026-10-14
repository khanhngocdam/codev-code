import { describe, expect, test } from "bun:test"
import { SANDBOX_NAME_MAX, sandboxNameUsable, validateSandboxName } from "./name-model"

describe("validateSandboxName", () => {
  test("accepts ordinary names", () => {
    expect(validateSandboxName("work", [])).toBeNull()
    expect(validateSandboxName("codev-hub", [])).toBeNull()
    expect(validateSandboxName("Repo_2.0", [])).toBeNull()
  })

  test("says nothing about an empty field", () => {
    // Nothing has been typed yet — that is not an error to show anyone.
    expect(validateSandboxName("", [])).toBeNull()
    expect(sandboxNameUsable("", [])).toBe(false)
  })

  test("rejects characters that are unsafe as a distro or directory name", () => {
    expect(validateSandboxName("my sandbox", [])).toEqual({ code: "charset" })
    expect(validateSandboxName("work/tmp", [])).toEqual({ code: "charset" })
    expect(validateSandboxName("hé", [])).toEqual({ code: "charset" })
  })

  test("rejects a leading dot or dash", () => {
    // A leading dot hides the data directory; a leading dash reads as a flag
    // to the wsl CLI.
    expect(validateSandboxName(".hidden", [])).toEqual({ code: "charset" })
    expect(validateSandboxName("-flag", [])).toEqual({ code: "charset" })
  })

  test("rejects a name past the length limit", () => {
    expect(validateSandboxName("a".repeat(SANDBOX_NAME_MAX), [])).toBeNull()
    expect(validateSandboxName("a".repeat(SANDBOX_NAME_MAX + 1), [])).toEqual({
      code: "too-long",
      max: SANDBOX_NAME_MAX,
    })
  })

  test("rejects a name already in use, ignoring case", () => {
    expect(validateSandboxName("work", ["work"])).toEqual({ code: "duplicate" })
    // macOS and Windows would give both sandboxes the same data directory.
    expect(validateSandboxName("Work", ["work"])).toEqual({ code: "duplicate" })
    expect(validateSandboxName("work2", ["work"])).toBeNull()
  })

  test("reports the charset problem before the duplicate one", () => {
    // Both are wrong; the message that tells the user what to type wins.
    expect(validateSandboxName("bad name", ["bad name"])).toEqual({ code: "charset" })
  })
})
