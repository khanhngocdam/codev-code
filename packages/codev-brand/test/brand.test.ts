import { describe, expect, test } from "bun:test"
import { brandLeaks, DOCS_URL, ISSUES_URL, PRODUCT_NAME, rebrand } from "../src"

describe("rebrand", () => {
  test("rewrites the identity line", () => {
    expect(rebrand("You are opencode, an interactive CLI tool that helps users.")).toBe(
      `You are ${PRODUCT_NAME}, an interactive CLI tool that helps users.`,
    )
    expect(rebrand("You are OpenCode, the best coding agent on the planet.")).toBe(
      `You are ${PRODUCT_NAME}, the best coding agent on the planet.`,
    )
  })

  test("routes support links at the fork", () => {
    expect(rebrand("report the issue at https://github.com/anomalyco/opencode/issues")).toBe(
      `report the issue at ${ISSUES_URL}`,
    )
    expect(rebrand("report the issue at\n  https://github.com/anomalyco/opencode")).toBe(
      "report the issue at\n  https://github.com/quickbeard/codev-code",
    )
    expect(rebrand("docs at https://opencode.ai/docs")).toBe(`docs at ${DOCS_URL}`)
    expect(rebrand("docs at https://opencode.ai")).toBe(`docs at ${DOCS_URL}`)
  })

  test("preserves identifiers the fork deliberately keeps", () => {
    const preserved = [
      'import type { Plugin } from "@opencode-ai/plugin"',
      '"$schema": "https://opencode.ai/config.json"',
      '"opencode-gemini-auth", "opencode-foo@1.2.3", ["opencode-bar", { "option": "value" }]',
      // The desktop appId and deep-link scheme used to be preserved here. They
      // are now ai.codev.desktop and codev://, so upstream doc text mentioning
      // opencode:// is stale rather than deliberately kept — rebrand still
      // leaves it alone, which doc sync may want to revisit.
      "state lives in opencode.db",
    ]
    for (const line of preserved) expect(rebrand(line)).toBe(line)
  })

  test("renames config files and directories", () => {
    expect(rebrand("`./opencode.json`, `./opencode.jsonc`, or `.opencode/opencode.json`")).toBe(
      "`./codev.json`, `./codev.jsonc`, or `.codev/codev.json`",
    )
  })

  test("keeps the binary name in command invocations", () => {
    expect(rebrand("run `opencode auth login`, then restart opencode")).toBe(
      `run \`codev auth login\`, then restart ${PRODUCT_NAME}`,
    )
  })

  test("is idempotent", () => {
    const once = rebrand("You are opencode. Docs: https://opencode.ai/docs")
    expect(rebrand(once)).toBe(once)
  })
})

describe("brandLeaks", () => {
  test("reports lines the rules did not cover", () => {
    expect(brandLeaks("You are opencode.")).toEqual([])
    expect(brandLeaks('import { x } from "@opencode-ai/core"')).toEqual([])
    expect(brandLeaks("Ask the OPENCODE team.")).toEqual(["Ask the OPENCODE team."])
  })
})
