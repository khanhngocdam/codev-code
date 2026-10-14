const LEGACY_PREFIX = "opencode."
const PREFIX = "codev."

// The browser build keeps every persisted store in localStorage under a
// `<store>:<key>` name, which before the rebrand meant `opencode.global.dat:server`
// and friends. Rename them in place so an upgrading tab keeps its recent servers and
// per-project UI state.
//
// Callers are the entry points that read persisted state, not a module side effect:
// the language dictionary warms up from localStorage while modules are still
// importing, so ordering between module initializers cannot be relied on. Once the
// sweep has run there is nothing left to match, so repeat calls only walk the key
// list.
export function renameLegacyLocalStorage() {
  if (typeof localStorage !== "object") return

  try {
    const legacy = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
      (name): name is string => !!name && name.startsWith(LEGACY_PREFIX),
    )

    for (const name of legacy) {
      const value = localStorage.getItem(name)
      // Remove first: a quota-bound store cannot hold both copies, and the value is
      // already in hand.
      localStorage.removeItem(name)
      if (value === null) continue
      const renamed = PREFIX + name.slice(LEGACY_PREFIX.length)
      if (localStorage.getItem(renamed) !== null) continue
      localStorage.setItem(renamed, value)
    }
  } catch {
    // Storage can be unavailable outright (private mode, blocked cookies), which the
    // persisted stores already handle by falling back to their in-memory cache.
  }
}
