import {
  buildGatewayConfig,
  cacheModelLimits,
  clearSkillhubCookie,
  ensureGatewayKey,
  fetchApiKey,
  fetchCodevConfig,
  fetchModels,
  fetchModelWindows,
  GATEWAY_PROVIDER,
  isKeyRefusal,
  loadAccount,
  loadApiKey,
  loadAuth,
  loadGatewayUrl,
  login,
  logout,
  probeSession,
  saveApiKey,
  saveCodevConfig,
  silentSso,
  validateApiKey,
  type AuthData,
} from "@codev/gateway"
import type {
  GatewayAccount,
  GatewayCompleteResult,
  GatewayKeyCheck,
  GatewaySetupResult,
  GatewaySsoState,
} from "@opencode-ai/app/gateway/types"

const RETRIES = 3

// Cap the key check so a slow or hung gateway never delays startup. A real
// /key/info round-trip is far under this; past it we cannot prove the key is
// dead, so we leave it alone (mirrors codev-hub's launch pre-flight).
const KEY_CHECK_TIMEOUT_MS = 2_500
// Same shape for the account probe: past the cap we cannot prove the session
// is dead, so the avatar stays. The verdict is remembered briefly because
// getAccount refetches on every state event.
const ACCOUNT_PROBE_TIMEOUT_MS = 2_500
const ACCOUNT_PROBE_TTL_MS = 60_000

type Deps = {
  openUrl: (url: string) => Promise<unknown>
  // Electron's net.fetch so enterprise proxies and PAC files apply.
  fetchImpl?: typeof fetch
  // Called once the gateway credentials are on disk, for the parts of the app
  // that read them somewhere other than the local server's config — the
  // sandboxes, which inject a guest config from them at boot and so cannot see
  // credentials that appear afterwards.
  onConfigured?: () => void
  // Injectable for tests; defaults to @codev/gateway.
  gateway?: Partial<GatewayFns>
}

type GatewayFns = {
  silentSso: typeof silentSso
  login: typeof login
  logout: typeof logout
  fetchCodevConfig: typeof fetchCodevConfig
  fetchApiKey: typeof fetchApiKey
  fetchModels: typeof fetchModels
  fetchModelWindows: typeof fetchModelWindows
  cacheModelLimits: typeof cacheModelLimits
  saveCodevConfig: typeof saveCodevConfig
  saveApiKey: typeof saveApiKey
  loadAccount: typeof loadAccount
  loadApiKey: typeof loadApiKey
  loadAuth: typeof loadAuth
  loadGatewayUrl: typeof loadGatewayUrl
  probeSession: typeof probeSession
  validateApiKey: typeof validateApiKey
  clearSkillhubCookie: typeof clearSkillhubCookie
}

export type GatewaySsoController = ReturnType<typeof createGatewaySsoController>

export function createGatewaySsoController(deps: Deps) {
  const gateway: GatewayFns = {
    silentSso,
    login,
    logout,
    fetchCodevConfig,
    fetchApiKey,
    fetchModels,
    fetchModelWindows,
    cacheModelLimits,
    saveCodevConfig,
    saveApiKey,
    loadAccount,
    loadApiKey,
    loadAuth,
    loadGatewayUrl,
    probeSession,
    validateApiKey,
    clearSkillhubCookie,
    ...deps.gateway,
  }
  const fetchOpts = { fetchImpl: deps.fetchImpl }
  const listeners = new Set<(state: GatewaySsoState) => void>()

  let state: GatewaySsoState = { phase: "idle", status: "" }
  // authUrl is carried forward unless the update names it: the sign-in URL is
  // set once by onReady, and the very next status line (login() logs as it
  // opens the browser) must not wipe it, or the renderer loses its open/copy/
  // paste-back fallback for the whole wait. Phase transitions that end the
  // wait pass `authUrl: undefined` explicitly.
  const setState = (next: Partial<GatewaySsoState>) => {
    state = {
      phase: next.phase ?? state.phase,
      status: next.status ?? state.status,
      authUrl: "authUrl" in next ? next.authUrl : state.authUrl,
      email: next.email ?? state.email,
      error: next.error,
    }
    listeners.forEach((listener) => listener(state))
  }

  // Cancelling aborts the attempt's signal — login() closes its loopback
  // server and rejects, so a browser callback that lands later cannot write a
  // session behind the user's back — and bumps the generation so any result
  // already in flight is dropped.
  let generation = 0
  let loginRun: Promise<AuthData> | undefined
  let loginAbort: AbortController | undefined
  let submitStash: ((pasted: string) => string | null) | undefined

  let session: AuthData | undefined
  let probeAt = 0
  let probeVerdict: "live" | "dead" | "unknown" = "unknown"
  let apiKey: string | undefined
  let gatewayUrl: string | undefined
  let manualKey = false
  let models: string[] = []

  const cancelled = () => new Error("login cancelled")

  const startLogin = async () => {
    // Single-flight: a second window attaches to the in-flight attempt instead
    // of racing a second loopback server.
    if (loginRun) {
      await loginRun
      return
    }
    const active = ++generation
    const abort = new AbortController()
    loginAbort = abort
    setState({ phase: "signing-in", status: "Starting SSO login...", authUrl: undefined, error: undefined })
    const run = (async () => {
      const cached = await gateway.silentSso(fetchOpts)
      if (cached) return cached
      return gateway.login({
        onLog: (message) => {
          if (generation === active) setState({ status: message })
        },
        onReady: (openBrowser, authUrl, submit) => {
          if (generation !== active) return
          submitStash = submit
          setState({ phase: "awaiting-callback", status: "Waiting for the browser sign-in...", authUrl })
          openBrowser()
        },
        openUrl: deps.openUrl,
        fetchImpl: deps.fetchImpl,
        signal: abort.signal,
      })
    })()
    loginRun = run
    try {
      const auth = await run
      if (generation !== active) throw cancelled()
      session = auth
      setState({ phase: "ready", status: "Signed in.", authUrl: undefined, email: auth.user.email })
    } catch (error) {
      if (generation !== active) throw cancelled()
      setState({
        phase: "error",
        status: "",
        authUrl: undefined,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    } finally {
      if (generation === active) {
        loginRun = undefined
        loginAbort = undefined
        submitStash = undefined
      }
    }
  }

  const withRetries = async <T>(label: string, run: () => Promise<T>) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run()
      } catch (error) {
        // A refusal is a policy answer, not a flaky network: the same request
        // gets the same answer, so spending the budget on it only delays the
        // renderer's fallback.
        if (attempt >= RETRIES || isKeyRefusal(error)) throw error
        setState({ status: `${label} failed — retrying (${attempt}/${RETRIES})...` })
      }
    }
  }

  return {
    getState: () => state,
    subscribe(listener: (state: GatewaySsoState) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    startLogin,
    submitCode(pasted: string) {
      if (!submitStash) throw new Error("no login in progress")
      return submitStash(pasted)
    },
    cancelLogin() {
      generation++
      loginAbort?.abort()
      loginAbort = undefined
      loginRun = undefined
      submitStash = undefined
      setState({ phase: "idle", status: "", authUrl: undefined, error: undefined })
    },
    // The disk answer, hardened against a refresh token the wrapper has since
    // rejected: an expired access token forces a bounded probe of the token
    // endpoint, and only a definite rejection hides the avatar — an
    // unreachable IdP must never log someone out visually. A live probe
    // persists the refreshed tokens, so the next call short-circuits on the
    // unexpired access token instead of re-probing.
    async getAccount(): Promise<GatewayAccount | null> {
      const account = gateway.loadAccount()
      if (!account) return null
      if (gateway.loadAuth()) return account
      if (Date.now() - probeAt > ACCOUNT_PROBE_TTL_MS) {
        probeVerdict = await Promise.race([
          gateway.probeSession(fetchOpts).catch(() => "unknown" as const),
          new Promise<"unknown">((resolve) => setTimeout(resolve, ACCOUNT_PROBE_TIMEOUT_MS, "unknown")),
        ])
        probeAt = Date.now()
      }
      if (probeVerdict === "dead") return null
      return account
    },
    // Hub-parity sign-out (the desktop face of `codevhub logout`): the gateway
    // fn drops the SSO block from the shared auth file (api key and config
    // survive — the configured provider keeps working), leaves the force-login
    // sentinel, and best-effort revokes the tokens; the admin cookie goes with
    // it, mirroring the hub command. The state emission below is what tells
    // every window's account UI to refetch.
    async logout() {
      // End any in-flight interactive attempt first — abort closes its
      // loopback server — so a late browser callback cannot write back the
      // session this sign-out just ended.
      generation++
      loginAbort?.abort()
      loginAbort = undefined
      loginRun = undefined
      submitStash = undefined
      session = undefined
      probeAt = 0
      await gateway.logout(fetchOpts)
      gateway.clearSkillhubCookie()
      // Wholesale reset rather than setState: its merge keeps a previous email.
      state = { phase: "idle", status: "" }
      listeners.forEach((listener) => listener(state))
    },
    async fetchSetup(): Promise<GatewaySetupResult> {
      const auth = session
      if (!auth) throw new Error("not signed in")
      setState({ phase: "fetching-setup", status: "Fetching gateway configuration..." })
      const config = await withRetries("Fetching gateway configuration", () =>
        gateway.fetchCodevConfig(auth.access_token, fetchOpts),
      )
      gateway.saveCodevConfig(config)
      gatewayUrl = config.gatewayUrl
      setState({ status: "Fetching gateway API key..." })
      // A refusal — the gateway declined this account, e.g. an email domain
      // outside its allowlist — is reported beside the no-key result rather
      // than thrown: the renderer's manual-key step is the right place to land
      // either way, and it shows the gateway's reason so the user knows why.
      const minted = await withRetries("Fetching gateway API key", () =>
        gateway.fetchApiKey(auth.access_token, fetchOpts),
      ).then(
        (key) => ({ key, refusal: undefined as string | undefined }),
        (error: unknown) => {
          if (!isKeyRefusal(error)) throw error
          return { key: "", refusal: error.reason }
        },
      )
      apiKey = minted.key
      manualKey = false
      setState({ phase: "ready", status: "" })
      return {
        gatewayUrl: config.gatewayUrl,
        hasApiKey: apiKey.length > 0,
        ...(minted.refusal ? { keyRefused: minted.refusal } : {}),
      }
    },
    // Startup pre-flight, the desktop twin of codev-hub's ensureFreshGatewayKey.
    // Gateway keys have a lifetime CoDev does not control, and nothing here
    // noticed a dead one: the provider stays "connected" with a credential that
    // 401s on every message, and the configure gate only fires when no provider
    // is connected at all — so the sign-in flow was unreachable exactly when it
    // was needed.
    //
    // A rejected key is refreshed silently when the SSO session still allows it,
    // which is the common case and costs the user nothing. Only a key that
    // cannot be refreshed without a browser round-trip asks for one.
    async ensureKey(): Promise<GatewayKeyCheck> {
      // The check itself is shared with the TUI (@codev/gateway ensureGatewayKey);
      // this wrapper adopts a refreshed session into the controller and passes
      // the rest through, needs-login reason included: the renderer's gate
      // prompts for a rejected key only, like the TUI.
      const result = await ensureGatewayKey({
        fetchImpl: deps.fetchImpl,
        timeoutMs: KEY_CHECK_TIMEOUT_MS,
        fns: gateway,
      })
      if (result.status !== "refreshed") return result
      session = result.auth
      apiKey = result.apiKey
      gatewayUrl = result.baseUrl
      manualKey = false
      deps.onConfigured?.()
      // The renderer owns writes to the local server, so hand it the credential
      // to merge into the auth registry the same way the configure flow does.
      return { status: "refreshed", providerIDs: result.providerIDs, apiKey: result.apiKey }
    },
    setManualApiKey(key: string) {
      if (!key.length) throw new Error("empty API key")
      apiKey = key
      manualKey = true
    },
    async fetchModels() {
      if (!apiKey || !gatewayUrl) throw new Error("gateway setup incomplete")
      const key = apiKey
      const url = gatewayUrl
      setState({ status: "Fetching models..." })
      models = await withRetries("Fetching models", () => gateway.fetchModels(key, url, fetchOpts))
      // Gateway-reported windows override the static table in the config block
      // complete() writes (limitsFor's remote tier). Never blocks the flow:
      // fetchModelWindows returns {} on any failure and an empty map is not
      // cached, so the static per-model table stands in.
      gateway.cacheModelLimits(await gateway.fetchModelWindows(key, url, fetchOpts))
      setState({ status: "" })
      return models
    },
    complete(model: string): GatewayCompleteResult {
      if (!apiKey || !gatewayUrl) throw new Error("gateway setup incomplete")
      // SSO-minted keys write no base_url to the auth file; only a manually
      // entered key records the URL it belongs to (mirrors the TUI flow).
      gateway.saveApiKey({ apiKey, baseUrl: manualKey ? gatewayUrl : undefined, model })
      // After the write, so anything reading the auth file sees the new
      // credentials, and before the caller patches the local server's config —
      // the two are independent consumers of the same login.
      deps.onConfigured?.()
      // The config block is keyless — codev.json must not carry the
      // credential. The renderer stores apiKey via the local server's auth API
      // (registry merge by provider id), mirroring the TUI flow.
      return {
        providerID: GATEWAY_PROVIDER.id,
        apiKey,
        config: buildGatewayConfig({ baseUrl: gatewayUrl, model, models }),
      }
    },
  }
}
