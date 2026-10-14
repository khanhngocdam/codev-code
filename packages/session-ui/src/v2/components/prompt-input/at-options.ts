import type { PromptInputV2Suggestion } from "./types"

export function atSuggestionCategory(item: PromptInputV2Suggestion) {
  if (item.kind === "reference") return "reference"
  if (item.kind === "agent") return "agent"
  if (item.kind === "resource") return "resource"
  if (item.recent) return "recent"
  return "file"
}

// Files are the dominant @ use case, so file groups (recent open tabs, then
// search results) rank ahead of references, agents, and MCP resources.
const rank = (category: string) => {
  if (category === "recent") return 0
  if (category === "file") return 1
  if (category === "reference") return 2
  if (category === "agent") return 3
  return 4
}

export function compareAtCategories(a: { category: string }, b: { category: string }) {
  return rank(a.category) - rank(b.category)
}
