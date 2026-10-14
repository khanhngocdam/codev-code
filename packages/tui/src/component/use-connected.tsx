import { createMemo } from "solid-js"
import { useSync } from "../context/sync"

// True unless the entry is the hosted Zen provider's free-tier auto-registration
// (its free models register without any auth). A deliberately-authenticated
// opencode still passes via its paid models.
export function isConnectedProvider(provider: { id: string; models: Record<string, { cost?: { input: number } }> }) {
  return provider.id !== "opencode" || Object.values(provider.models).some((model) => model.cost?.input !== 0)
}

export function useConnected() {
  const sync = useSync()
  return createMemo(() => sync.data.provider.some(isConnectedProvider))
}
