import { describe, expect, test } from "bun:test"
import { BackendError, GATEWAY_PROVIDER, LEGACY_GATEWAY_PROVIDER_IDS, type AuthData } from "@codev/gateway"
import { createGatewaySsoController } from "./controller"

const auth: AuthData = {
  access_token: "token",
  id_token: "id",
  expires_at: Date.now() + 60_000,
  user: { sub: "sub", email: "user@example.test", displayName: "User" },
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const controllerWith = (gateway: Parameters<typeof createGatewaySsoController>[0]["gateway"]) =>
  createGatewaySsoController({ openUrl: async () => {}, gateway })

describe("gateway sso controller", () => {
  test("startLogin is single-flight across callers", async () => {
    let logins = 0
    const gate = deferred<AuthData>()
    const controller = controllerWith({
      silentSso: async () => null,
      login: async () => {
        logins++
        return gate.promise
      },
    })

    const first = controller.startLogin()
    const second = controller.startLogin()
    gate.resolve(auth)
    await Promise.all([first, second])
    expect(logins).toBe(1)
    expect(controller.getState().phase).toBe("ready")
    expect(controller.getState().email).toBe("user@example.test")
  })

  test("cancelLogin drops a stale attempt's late result", async () => {
    const gate = deferred<AuthData>()
    const controller = controllerWith({
      silentSso: async () => null,
      login: async () => gate.promise,
    })

    const run = controller.startLogin()
    controller.cancelLogin()
    expect(controller.getState().phase).toBe("idle")

    gate.resolve(auth)
    expect(run).rejects.toThrow("login cancelled")
    // The stale success must not flip the state away from idle.
    await run.catch(() => {})
    expect(controller.getState().phase).toBe("idle")
  })

  test("submitCode passes the inline error contract through", async () => {
    const gate = deferred<AuthData>()
    const controller = controllerWith({
      silentSso: async () => null,
      login: async (options) => {
        options.onReady(
          // The real login() logs as it opens the browser, right after the
          // controller has recorded the URL — that status line must not wipe
          // the URL the renderer's fallback controls hang off.
          () => options.onLog("Opening browser for SSO login..."),
          "https://sso.example.test/authorize",
          (pasted) => (pasted === "good" ? null : "No authorization code found."),
        )
        return gate.promise
      },
    })

    const run = controller.startLogin()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(controller.getState().phase).toBe("awaiting-callback")
    expect(controller.getState().status).toBe("Opening browser for SSO login...")
    expect(controller.getState().authUrl).toBe("https://sso.example.test/authorize")
    expect(controller.submitCode("bad")).toBe("No authorization code found.")
    expect(controller.submitCode("good")).toBe(null)
    gate.resolve(auth)
    await run
    expect(controller.getState().phase).toBe("ready")
    expect(controller.getState().authUrl).toBeUndefined()
  })

  test("cancelLogin and logout abort the attempt so login() can close its server", async () => {
    for (const end of ["cancelLogin", "logout"] as const) {
      let signal: AbortSignal | undefined
      const controller = controllerWith({
        silentSso: async () => null,
        login: async (options) => {
          signal = options.signal
          return new Promise((_resolve, reject) => {
            options.signal?.addEventListener("abort", () => reject(new Error("Login cancelled")))
          })
        },
        logout: async () => true,
        clearSkillhubCookie: () => false,
      })

      const run = controller.startLogin()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(signal?.aborted).toBe(false)
      await controller[end]()
      expect(signal?.aborted).toBe(true)
      await expect(run).rejects.toThrow("login cancelled")
      expect(controller.getState().phase).toBe("idle")
    }
  })

  test("the host fetch reaches the silent refresh and the login exchange", async () => {
    const fetchImpl: typeof fetch = (async (_input: string | URL | Request) => new Response("")) as typeof fetch
    let silentFetch: typeof fetch | undefined
    let loginFetch: typeof fetch | undefined
    const controller = createGatewaySsoController({
      openUrl: async () => {},
      fetchImpl,
      gateway: {
        silentSso: async (opts) => {
          silentFetch = opts?.fetchImpl
          return null
        },
        login: async (options) => {
          loginFetch = options.fetchImpl
          return auth
        },
      },
    })
    await controller.startLogin()
    expect(silentFetch).toBe(fetchImpl)
    expect(loginFetch).toBe(fetchImpl)
  })

  test("fetchSetup retries and reports the manual-key path", async () => {
    let configCalls = 0
    const saved: unknown[] = []
    const controller = controllerWith({
      silentSso: async () => auth,
      fetchCodevConfig: async () => {
        configCalls++
        if (configCalls < 3) throw new Error("flaky")
        return { supabaseUrl: "s", supabaseAnonKey: "k", gatewayUrl: "https://gw.example.test" }
      },
      fetchApiKey: async () => "",
      saveCodevConfig: (config) => {
        saved.push(config)
      },
    })

    await controller.startLogin()
    const setup = await controller.fetchSetup()
    expect(configCalls).toBe(3)
    expect(saved).toHaveLength(1)
    expect(setup).toEqual({ gatewayUrl: "https://gw.example.test", hasApiKey: false })
  })

  test("fetchSetup does not retry a key refusal and reports the gateway's reason", async () => {
    let keyCalls = 0
    const reason =
      "The gateway declined to issue a key for user@os.example.test: Only @example.test emails are supported"
    const controller = controllerWith({
      silentSso: async () => auth,
      fetchCodevConfig: async () => ({ supabaseUrl: "s", supabaseAnonKey: "k", gatewayUrl: "https://gw.example.test" }),
      fetchApiKey: async () => {
        keyCalls++
        throw new BackendError(`Backend /auth/exchange failed (403): ${reason}`, 403, reason, "key_refused")
      },
      saveCodevConfig: () => {},
    })

    await controller.startLogin()
    const setup = await controller.fetchSetup()
    // One attempt: the answer is a policy, not a flaky network.
    expect(keyCalls).toBe(1)
    expect(setup).toEqual({ gatewayUrl: "https://gw.example.test", hasApiKey: false, keyRefused: reason })
    expect(controller.getState().phase).toBe("ready")
  })

  test("retry exhaustion surfaces the last error", async () => {
    const controller = controllerWith({
      silentSso: async () => auth,
      fetchCodevConfig: async () => {
        throw new Error("backend down")
      },
    })

    await controller.startLogin()
    expect(controller.fetchSetup()).rejects.toThrow("backend down")
  })

  test("complete writes the auth file and returns the key beside a keyless aigw config", async () => {
    const savedKeys: unknown[] = []
    const cachedWindows: unknown[] = []
    const controller = controllerWith({
      silentSso: async () => auth,
      fetchCodevConfig: async () => ({ supabaseUrl: "s", supabaseAnonKey: "k", gatewayUrl: "https://gw.example.test" }),
      fetchApiKey: async () => "sk-live",
      fetchModels: async () => ["model-a", "model-b"],
      fetchModelWindows: async () => ({ "model-a": { context: 300000 } }),
      cacheModelLimits: (windows) => {
        cachedWindows.push(windows)
      },
      saveCodevConfig: () => {},
      saveApiKey: (creds) => {
        savedKeys.push(creds)
      },
    })

    await controller.startLogin()
    await controller.fetchSetup()
    await controller.fetchModels()
    const result = controller.complete("model-a")

    // SSO-minted keys record no base_url (mirrors the TUI flow).
    expect(savedKeys).toEqual([{ apiKey: "sk-live", baseUrl: undefined, model: "model-a" }])
    // Gateway-reported windows were cached for the config block's limitsFor.
    expect(cachedWindows).toEqual([{ "model-a": { context: 300000 } }])
    expect(result.providerID).toBe("aigw")
    // The key rides beside the config for the renderer's auth.set; the config
    // block itself must not carry it (codev.json stays credential-free).
    expect(result.apiKey).toBe("sk-live")
    const provider = (result.config as { provider: Record<string, { models: Record<string, unknown> }> }).provider
    expect(Object.keys(provider)).toEqual(["aigw"])
    expect(Object.keys(provider.aigw.models)).toEqual(["model-a", "model-b"])
    expect((provider.aigw as { options: Record<string, unknown> }).options).not.toHaveProperty("apiKey")
  })

  // The sandboxes read the auth file at boot, so they have to be told a login
  // happened — and only after it is on disk, or they would re-resolve egress
  // from the credentials they already had.
  test("complete announces the new credentials once they are saved", async () => {
    const order: string[] = []
    const controller = createGatewaySsoController({
      openUrl: async () => {},
      onConfigured: () => order.push("configured"),
      gateway: {
        silentSso: async () => auth,
        fetchCodevConfig: async () => ({
          supabaseUrl: "s",
          supabaseAnonKey: "k",
          gatewayUrl: "https://gw.example.test",
        }),
        fetchApiKey: async () => "sk-live",
        saveCodevConfig: () => {},
        saveApiKey: () => order.push("saved"),
      },
    })

    await controller.startLogin()
    await controller.fetchSetup()
    controller.complete("model-a")
    expect(order).toEqual(["saved", "configured"])
  })

  test("a manually entered key records its base URL", async () => {
    const savedKeys: { baseUrl?: string }[] = []
    const controller = controllerWith({
      silentSso: async () => auth,
      fetchCodevConfig: async () => ({ supabaseUrl: "s", supabaseAnonKey: "k", gatewayUrl: "https://gw.example.test" }),
      fetchApiKey: async () => "",
      saveCodevConfig: () => {},
      saveApiKey: (creds) => {
        savedKeys.push(creds)
      },
    })

    await controller.startLogin()
    await controller.fetchSetup()
    controller.setManualApiKey("sk-manual")
    controller.complete("model-a")
    expect(savedKeys[0]?.baseUrl).toBe("https://gw.example.test")
  })

  // The avatar's data source: disk identity hardened by the session probe.
  // Only a definite "dead" hides it — an unreachable IdP proves nothing.
  describe("getAccount", () => {
    const account = { email: "user@example.test", displayName: "User" }

    test("a live access token skips the probe", async () => {
      let probes = 0
      const controller = controllerWith({
        loadAccount: () => account,
        loadAuth: () => auth,
        probeSession: async () => {
          probes++
          return "dead"
        },
      })
      expect(await controller.getAccount()).toEqual(account)
      expect(probes).toBe(0)
    })

    test("a dead probe hides the account", async () => {
      const controller = controllerWith({
        loadAccount: () => account,
        loadAuth: () => null,
        probeSession: async () => "dead",
      })
      expect(await controller.getAccount()).toBeNull()
    })

    test("an unknown probe stays optimistic and the verdict is cached", async () => {
      let probes = 0
      const controller = controllerWith({
        loadAccount: () => account,
        loadAuth: () => null,
        probeSession: async () => {
          probes++
          return "unknown"
        },
      })
      expect(await controller.getAccount()).toEqual(account)
      expect(await controller.getAccount()).toEqual(account)
      expect(probes).toBe(1)
    })

    test("no identity on disk is null without probing", async () => {
      let probes = 0
      const controller = controllerWith({
        loadAccount: () => null,
        loadAuth: () => null,
        probeSession: async () => {
          probes++
          return "live"
        },
      })
      expect(await controller.getAccount()).toBeNull()
      expect(probes).toBe(0)
    })
  })

  test("logout ends the session, clears the cookie, and resets state", async () => {
    const calls: string[] = []
    const controller = controllerWith({
      silentSso: async () => auth,
      logout: async () => {
        calls.push("logout")
        return true
      },
      clearSkillhubCookie: () => {
        calls.push("cookie")
        return true
      },
    })

    await controller.startLogin()
    expect(controller.getState().email).toBe("user@example.test")

    await controller.logout()
    expect(calls).toEqual(["logout", "cookie"])
    expect(controller.getState()).toEqual({ phase: "idle", status: "" })
  })

  test("logout cancels an in-flight login so its late result is dropped", async () => {
    const gate = deferred<AuthData>()
    const controller = controllerWith({
      silentSso: async () => null,
      login: async () => gate.promise,
      logout: async () => true,
      clearSkillhubCookie: () => false,
    })

    const run = controller.startLogin()
    await controller.logout()

    gate.resolve(auth)
    expect(run).rejects.toThrow("login cancelled")
    await run.catch(() => {})
    expect(controller.getState().phase).toBe("idle")
    expect(controller.getState().email).toBeUndefined()
  })

  // The startup pre-flight, the desktop twin of codev-hub's
  // ensureFreshGatewayKey. Only a definite rejection acts, and it prompts only
  // when a silent re-mint is impossible.
  describe("ensureKey", () => {
    const creds = { apiKey: "sk-old", model: "m", baseUrl: "https://gw.test" }

    test("leaves a valid key alone", async () => {
      const controller = controllerWith({
        loadApiKey: () => creds,
        validateApiKey: async () => true,
      })

      expect(await controller.ensureKey()).toEqual({ status: "ok" })
    })

    // A gateway that cannot be reached is not evidence the key is dead, and
    // must never cost someone their session.
    test("leaves the key alone when validation cannot answer", async () => {
      let refreshed = false
      const controller = controllerWith({
        loadApiKey: () => creds,
        validateApiKey: async () => {
          throw new Error("network down")
        },
        silentSso: async () => {
          refreshed = true
          return auth
        },
      })

      expect(await controller.ensureKey()).toEqual({ status: "ok" })
      expect(refreshed).toBe(false)
    })

    test("re-mints a rejected key silently and hands back the credential", async () => {
      let saved: { apiKey: string; model?: string } | undefined
      const controller = controllerWith({
        loadApiKey: () => creds,
        validateApiKey: async () => false,
        silentSso: async () => auth,
        fetchApiKey: async () => "sk-new",
        saveApiKey: (next) => {
          saved = next
        },
      })

      expect(await controller.ensureKey()).toEqual({
        status: "refreshed",
        // Legacy ids ride along so a pre-rename config block is re-keyed too.
        providerIDs: [GATEWAY_PROVIDER.id, ...LEGACY_GATEWAY_PROVIDER_IDS],
        apiKey: "sk-new",
      })
      expect(saved?.apiKey).toBe("sk-new")
      // The rest of the record survives: model and provider identity are what a
      // manually named provider is rewritten from.
      expect(saved?.model).toBe("m")
    })

    test("asks for a login when the session cannot re-mint", async () => {
      const controller = controllerWith({
        loadApiKey: () => creds,
        validateApiKey: async () => false,
        silentSso: async () => null,
      })

      expect(await controller.ensureKey()).toEqual({ status: "needs-login", reason: "rejected" })
    })

    // The reason travels to the renderer, whose gate only prompts for a
    // rejected key: a desktop set up with some other provider must not be
    // asked to sign in on every launch.
    test("reports a missing key as such, not as a rejection", async () => {
      const controller = controllerWith({ loadApiKey: () => null })

      expect(await controller.ensureKey()).toEqual({ status: "needs-login", reason: "no-key" })
    })

    // SSO-minted keys record no base_url, so the saved gateway URL is the only
    // thing left to validate against.
    test("falls back to the saved gateway url when the key records none", async () => {
      let seen = ""
      const controller = controllerWith({
        loadApiKey: () => ({ apiKey: "sk-old", model: "m" }),
        loadGatewayUrl: () => "https://saved.test",
        validateApiKey: async (_key, baseUrl) => {
          seen = baseUrl
          return true
        },
        probeSession: async () => "live",
      })

      expect(await controller.ensureKey()).toEqual({ status: "ok" })
      expect(seen).toBe("https://saved.test")
    })

    // The renderer's gate traps the app on this reason, so the controller
    // must hand it through untouched.
    test("passes an expired SSO session through to the renderer", async () => {
      const controller = controllerWith({
        loadApiKey: () => ({ apiKey: "sk-old", model: "m" }),
        loadGatewayUrl: () => "https://saved.test",
        validateApiKey: async () => true,
        probeSession: async () => "dead",
      })

      expect(await controller.ensureKey()).toEqual({ status: "needs-login", reason: "expired" })
    })
  })
})
