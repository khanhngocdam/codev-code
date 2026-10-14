import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { useFilteredList } from "@opencode-ai/ui/hooks"
import { atSuggestionCategory, compareAtCategories } from "@opencode-ai/session-ui/v2/prompt-input/at-options"
import type { PromptInputV2Suggestion } from "@opencode-ai/session-ui/v2/prompt-input/types"

// The `@` menu's item resolver, mirroring createPromptInputV2Controller's
// contextList. Rebuilt here rather than driven through the controller, which
// needs an editor, a store and a dozen callbacks to stand up; what is worth
// pinning is which items a query produces and in what order.
const buildList = (
  context: PromptInputV2Suggestion[],
  searchContextFiles: (query: string) => PromptInputV2Suggestion[],
  queries: string[],
) =>
  useFilteredList<PromptInputV2Suggestion>({
    items: async (query) => {
      const fixed = context.filter((item) => item.kind !== "file")
      const recent = context.filter((item) => item.kind === "file" && item.recent)
      const seen = new Set(recent.map((item) => item.id))
      queries.push(query)
      const files = searchContextFiles(query).filter((item) => !seen.has(item.id))
      return [...fixed, ...recent, ...files]
    },
    key: (item) => item.id,
    filterKeys: ["label"],
    skipFilter: (item) => item.kind === "file" && !item.recent,
    groupBy: atSuggestionCategory,
    sortGroupsBy: compareAtCategories,
  })

const agents: PromptInputV2Suggestion[] = [
  { id: "agent:general", kind: "agent", label: "@general" },
  { id: "agent:explore", kind: "agent", label: "@explore" },
]

const found: PromptInputV2Suggestion[] = [
  { id: "file:src/index.ts", kind: "file", label: "src/index.ts", path: "src/index.ts" },
  { id: "file:package.json", kind: "file", label: "package.json", path: "package.json" },
]

const settle = async (list: ReturnType<typeof buildList>) => {
  for (let i = 0; i < 100 && list.flat().length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return list.flat()
}

describe("@ menu items", () => {
  // A bare "@" with no open tabs listed only agents: the empty query returned
  // the fixed entries without ever asking for files, which is most of what "@"
  // is for. The search backend ranks its own top entries for an empty needle.
  test("searches for files on a bare @", async () => {
    await createRoot(async (dispose) => {
      const queries: string[] = []
      const flat = await settle(buildList(agents, () => found, queries))

      expect(queries).toContain("")
      expect(flat.map((item) => item.label)).toEqual(["src/index.ts", "package.json", "@general", "@explore"])
      dispose()
    })
  })

  // Open tabs still lead, and the search must not list one a second time.
  test("keeps open tabs first and does not duplicate them", async () => {
    await createRoot(async (dispose) => {
      const withRecent: PromptInputV2Suggestion[] = [
        ...agents,
        { id: "file:src/index.ts", kind: "file", label: "src/index.ts", path: "src/index.ts", recent: true },
      ]
      const flat = await settle(buildList(withRecent, () => found, []))

      expect(flat.map((item) => item.label)).toEqual(["src/index.ts", "package.json", "@general", "@explore"])
      dispose()
    })
  })
})
