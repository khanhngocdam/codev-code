// Wire contract between the desktop main process's gateway SSO controller and
// the renderer, mirroring the sandbox pattern (src/sandbox/types.ts): the app
// owns the types, preload aliases them, and the main process keeps the
// node-flavored implementation in packages/desktop — the app must never import
// @codev/gateway.

export type GatewaySsoPhase =
  | "idle"
  | "signing-in"
  | "awaiting-callback"
  | "exchanging"
  | "fetching-setup"
  | "ready"
  | "error"

export type GatewaySsoState = {
  phase: GatewaySsoPhase
  // Human-readable progress line streamed from the login/setup steps.
  status: string
  // The manual authorize URL, present while awaiting the browser callback so
  // the dialog can offer an open-link/copy fallback.
  authUrl?: string
  // Signed-in account label once authentication completed.
  email?: string
  error?: string
}

export type GatewaySetupResult = {
  gatewayUrl: string
  // False when the account has no provisioned key: the dialog must collect one
  // manually via setManualApiKey before fetching models.
  hasApiKey: boolean
  // Set (with hasApiKey false) when the gateway declined to issue this account
  // a key — e.g. an email domain outside its allowlist. The gateway's own
  // sentence, for the manual-key step to show: the user should learn why they
  // are being asked for a key by hand, and that retrying will not change it.
  keyRefused?: string
}

export type GatewayCompleteResult = {
  providerID: string
  // The gateway credential the renderer stores via the local server's auth API
  // (auth.json registry merge by provider id) before patching the config.
  apiKey: string
  // The keyless buildGatewayConfig fragment the renderer PATCHes into the
  // global config — codev.json must not carry the credential.
  config: Record<string, unknown>
}

// Outcome of the startup key pre-flight (controller.ensureKey).
export type GatewayKeyCheck =
  // Key validated, or the gateway could not be reached to say otherwise.
  | { status: "ok" }
  // A rejected key was re-minted silently; the renderer merges the credential
  // into the local server's auth registry, since only it writes to the server.
  // Every id in providerIDs gets the key: the current SSO identity plus its
  // pre-rename spellings, so a config block written before an identity rename
  // is re-keyed too instead of 401ing on a credential nothing updates.
  | { status: "refreshed"; providerIDs: string[]; apiKey: string }
  // "no-key": nothing stored — a machine set up with a non-gateway provider
  // (the Custom and Connect provider paths never write the shared auth file),
  // or never set up. "rejected": the gateway refused the stored key and the
  // SSO session could not re-mint it without a browser sign-in. "expired": the
  // SSO session behind an SSO-minted key is dead — the gate traps the app
  // until the user signs in again.
  | { status: "needs-login"; reason: "no-key" | "rejected" | "expired" }

// The signed-in identity from the shared auth file — present whenever an SSO
// session (live or refresh-revivable) is on disk, independent of the login
// dialog's transient state.
export type GatewayAccount = {
  email: string
  displayName: string
}

export type GatewaySsoPlatform = {
  getState(): Promise<GatewaySsoState>
  subscribe(cb: (state: GatewaySsoState) => void): () => void
  // Starts (or attaches to) the login attempt; resolves once authenticated.
  startLogin(): Promise<void>
  // Manual paste fallback; resolves an inline error message, or null when the
  // pasted callback/code was accepted.
  submitCode(pasted: string): Promise<string | null>
  cancelLogin(): Promise<void>
  // Fetches and persists the gateway configuration and exchanges the SSO
  // session for an API key.
  fetchSetup(): Promise<GatewaySetupResult>
  setManualApiKey(apiKey: string): Promise<void>
  fetchModels(): Promise<string[]>
  // Persists credentials to the shared auth file and returns the provider
  // config fragment for the chosen default model.
  complete(model: string): Promise<GatewayCompleteResult>
  // Validates the stored key, refreshing it silently when it is rejected and
  // the SSO session still allows it. Never prompts.
  ensureKey(): Promise<GatewayKeyCheck>
  // Whether the launch-time stats push stalled because the CoDev SSO session
  // died, and this launch should say so. Lives on the SSO namespace because
  // signing back in is the whole remedy. Consumed: the main process hands the
  // stall to the first asker, so a second window stays quiet.
  consumeSignInNudge(): Promise<boolean>
  // Reads the signed-in identity from the shared auth file; null when logged
  // out. Callers refetch on subscribe events — login and logout both emit.
  getAccount(): Promise<GatewayAccount | null>
  // Hub-parity sign-out: ends the SSO session (tokens revoked best-effort,
  // force-login sentinel left for the next login) but keeps the gateway API
  // key, so the configured provider keeps working.
  logout(): Promise<void>
}
