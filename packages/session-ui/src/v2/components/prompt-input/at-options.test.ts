import { describe, expect, test } from "bun:test"
import type { PromptInputV2Suggestion } from "./types"
import { atSuggestionCategory, compareAtCategories } from "./at-options"

const suggestions: PromptInputV2Suggestion[] = [
  { id: "reference:effect", kind: "reference", label: "@effect", path: "/refs/effect" },
  { id: "agent:general", kind: "agent", label: "@general" },
  { id: "resource:mcp:docs", kind: "resource", label: "@docs", path: "mcp://docs" },
  { id: "file:src/open.ts", kind: "file", label: "src/open.ts", path: "src/open.ts", recent: true },
  { id: "file:src/found.ts", kind: "file", label: "src/found.ts", path: "src/found.ts" },
]

describe("atSuggestionCategory", () => {
  test("categorizes every suggestion shape", () => {
    expect(suggestions.map(atSuggestionCategory)).toEqual(["reference", "agent", "resource", "recent", "file"])
  })
})

describe("compareAtCategories", () => {
  test("ranks file groups before references, agents, and resources", () => {
    const sorted = ["reference", "agent", "resource", "recent", "file"]
      .map((category) => ({ category }))
      .sort(compareAtCategories)
      .map((group) => group.category)
    expect(sorted).toEqual(["recent", "file", "reference", "agent", "resource"])
  })
})
