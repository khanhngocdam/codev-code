import type { NormalizedProviderListResponse } from "@opencode-ai/session-ui/context"

// Upstream's hosted providers are not offered in this fork (mirrors the TUI's
// dialog-provider/dialog-model filters): they never appear in the catalog, so
// no picker, connect dialog, or default-model fallback can reach them.
const HIDDEN_PROVIDERS = ["opencode", "opencode-go"]

export function filterHiddenProviders(list: NormalizedProviderListResponse): NormalizedProviderListResponse {
  const all = new Map(list.all)
  for (const id of HIDDEN_PROVIDERS) all.delete(id)
  return {
    ...list,
    all,
    // `connected` feeds the configure gate's "is anything set up" check, so it
    // follows the TUI's isConnectedProvider semantics instead of the catalog
    // rule: the server auto-registers `opencode` with free models and a public
    // key when nothing is configured, and only that unauthenticated free tier
    // is dropped — a deliberately configured paid Zen account still counts as
    // configured (though its models stay hidden, as in the TUI).
    connected: list.connected.filter((id) => {
      if (id !== "opencode") return true
      return Object.values(list.all.get(id)?.models ?? {}).some((model) => model.cost?.input)
    }),
    default: Object.fromEntries(Object.entries(list.default).filter(([id]) => !HIDDEN_PROVIDERS.includes(id))),
  }
}
