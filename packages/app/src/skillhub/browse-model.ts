import { createSignal } from "solid-js"
import type { SkillHubDomain, SkillHubSort } from "@opencode-ai/sdk/v2/client"

// Browse state lives at module level rather than in the page: the desktop's
// MemoryRouter has no shareable URLs, so the model — not the URL — is what
// keeps search/sort/domain/page alive across a detour into a skill's detail
// page and back.
export function createBrowseModel(debounceMs = 300) {
  const [input, setInput] = createSignal("")
  const [search, setSearch] = createSignal("")
  const [sort, setSort] = createSignal<SkillHubSort>("featured")
  const [domain, setDomain] = createSignal<SkillHubDomain | undefined>(undefined)
  const [page, setPage] = createSignal(1)
  let timer: ReturnType<typeof setTimeout> | undefined

  return {
    input,
    search,
    sort,
    domain,
    page,
    setPage,
    // The raw input updates immediately; the query it drives settles after the
    // debounce so a keystroke burst costs one request. Any filter change lands
    // back on page 1 — a page number only means something within one query.
    setInput(value: string) {
      setInput(value)
      clearTimeout(timer)
      timer = setTimeout(() => {
        setSearch(value.trim())
        setPage(1)
      }, debounceMs)
    },
    setSort(value: SkillHubSort) {
      setSort(value)
      setPage(1)
    },
    setDomain(value: SkillHubDomain | undefined) {
      setDomain(value)
      setPage(1)
    },
  }
}

export const browseModel = createBrowseModel()
