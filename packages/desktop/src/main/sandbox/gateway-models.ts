// The gateway's model catalogue, for the config a sandbox guest is handed at
// boot. The login only records the one model that was chosen, so a guest built
// from the auth file alone offers a single model while the local server offers
// the whole catalogue — asking the gateway is what closes that gap.
//
// Cached because every sandbox start would otherwise re-ask, and a machine that
// cannot reach the gateway would pay the fetch timeout on each one. The key is
// the credentials themselves, so a rotated token or a different gateway misses
// the cache by construction and a stale catalogue cannot outlive the login it
// came from.
export function createGatewayModelsCache(fetchModels: (apiKey: string, baseUrl: string) => Promise<string[]>) {
  let entry: { key: string; models: Promise<string[]> } | undefined

  return (apiKey: string, baseUrl: string) => {
    const key = `${apiKey}\n${baseUrl}`
    if (entry?.key === key) return entry.models
    // A failure resolves to no models rather than rejecting: the guest then
    // gets just the model the login recorded, which is exactly what it got
    // before this existed, so an unreachable gateway costs a shorter model
    // picker and never a failed sandbox start. It is also dropped from the
    // cache, so the next start tries again instead of being stuck without a
    // catalogue until the app is relaunched.
    const models = fetchModels(apiKey, baseUrl).catch(() => {
      if (entry?.key === key) entry = undefined
      return []
    })
    entry = { key, models }
    return models
  }
}
