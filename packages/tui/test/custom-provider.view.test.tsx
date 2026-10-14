import { expect, mock, test } from "bun:test"
import type { TuiPluginApi } from "@opencode-ai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import type { ClipboardService } from "../src/context/clipboard"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json, type FetchHandler } from "./fixture/tui-sdk"

const GATE = "Configure CoDev Code"

async function readBody(input: RequestInfo | URL, init?: RequestInit) {
  if (input instanceof Request)
    return input
      .clone()
      .json()
      .catch(() => undefined)
  if (typeof init?.body === "string") return JSON.parse(init.body)
  return undefined
}

async function waitFrame(setup: Awaited<ReturnType<typeof createTestRenderer>>, fn: (frame: string) => boolean) {
  const start = Date.now()
  while (true) {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (fn(frame)) return frame
    if (Date.now() - start > 15_000) throw new Error("timed out waiting for frame:\n" + frame)
    await Bun.sleep(25)
  }
}

async function waitUntil(setup: Awaited<ReturnType<typeof createTestRenderer>>, fn: () => boolean) {
  const start = Date.now()
  while (!fn()) {
    await setup.renderOnce()
    if (Date.now() - start > 15_000) throw new Error("timed out waiting for condition")
    await Bun.sleep(25)
  }
}

// Boots the app with an injected fetch that captures the SDK writes the flow
// makes (PUT /auth/{id}, PATCH /global/config) and answers instance.dispose,
// delegating every other (sync) call to the default fixture. `override` can add
// stateful provider responses. fetchModels uses the GLOBAL fetch, so the base
// URL the test types must point at a real loopback server, not this one.
async function boot(override?: FetchHandler, onConfigWrite?: (body: any) => void, clipboard?: ClipboardService) {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const base = createFetch(override, events)
  const captured = { auth: [] as { providerID: string; body: unknown }[], config: [] as any[] }

  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase()
    if (method === "PUT" && url.pathname.startsWith("/auth/")) {
      captured.auth.push({
        providerID: decodeURIComponent(url.pathname.slice("/auth/".length)),
        body: await readBody(input, init),
      })
      return json({})
    }
    if (method === "PATCH" && url.pathname === "/global/config") {
      const body = await readBody(input, init)
      captured.config.push(body)
      // Flip fixture state before returning, so the flow's follow-up bootstrap
      // sees the new provider (no race against the response resolving).
      onConfigWrite?.(body)
      return json({})
    }
    if (method === "POST" && url.pathname === "/instance/dispose") return json({})
    return base.fetch(input, init)
  }) as typeof globalThis.fetch

  let api: TuiPluginApi | undefined
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  const { run } = await import("../src/app")
  const task = Effect.runPromise(
    run({
      url: "http://test",
      directory,
      config: createTuiResolvedConfig({ plugin_enabled: {} }),
      fetch,
      events: events.source,
      clipboard,
      args: { continue: true },
      pluginHost: {
        async start(input) {
          api = input.api
          started()
        },
        async dispose() {},
      },
    }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
  )
  await ready
  return { setup, task, captured, api: () => api }
}

async function teardown(boot_: Awaited<ReturnType<typeof boot>>) {
  boot_.api()?.keymap.dispatchCommand("app.exit")
  await boot_.task
  if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
  mock.restore()
}

// Types a value into the focused prompt and submits it.
async function answer(setup: Awaited<ReturnType<typeof createTestRenderer>>, value: string) {
  if (value) await setup.mockInput.typeText(value)
  setup.mockInput.pressEnter()
}

test("the gate offers SSO, Custom provider, and Connect provider", async () => {
  const boot_ = await boot()
  try {
    const frame = await waitFrame(boot_.setup, (f) => f.includes(GATE))
    expect(frame).toContain("Login with SSO")
    expect(frame).toContain("Custom provider")
    expect(frame).toContain("Connect provider")
  } finally {
    await teardown(boot_)
  }
})

test("Connect provider opens the upstream connect dialog", async () => {
  const boot_ = await boot()
  try {
    await waitFrame(boot_.setup, (f) => f.includes(GATE))
    boot_.setup.mockInput.pressArrow("down")
    boot_.setup.mockInput.pressArrow("down")
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (f) => f.includes("Connect a provider"))
  } finally {
    await teardown(boot_)
  }
})

test("Custom provider with a base URL discovers models and writes the codev.json block", async () => {
  const models = Bun.serve({
    port: 0,
    fetch: () => Response.json({ data: [{ id: "mock-small" }, { id: "mock-large" }] }),
  })
  const modelsBase = `http://127.0.0.1:${models.port}`
  let configured = false
  const provider = {
    id: "mockgw",
    name: "mockgw",
    models: { "mock-small": { name: "mock-small" }, "mock-large": { name: "mock-large" } },
  }
  const boot_ = await boot(
    (url) => {
      // After the block is written, bootstrap must surface the provider so the
      // flow lands in the model picker instead of the credential-only fallback.
      if (url.pathname === "/config/providers")
        return json(
          configured ? { providers: [provider], default: { mockgw: "mock-small" } } : { providers: [], default: {} },
        )
      if (url.pathname === "/provider")
        return json(
          configured
            ? { all: [provider], default: {}, connected: ["mockgw"] }
            : { all: [], default: {}, connected: [] },
        )
      return undefined
    },
    () => (configured = true),
  )
  try {
    await waitFrame(boot_.setup, (f) => f.includes(GATE))
    boot_.setup.mockInput.pressArrow("down") // Custom provider
    boot_.setup.mockInput.pressEnter()

    await waitFrame(boot_.setup, (f) => f.includes("Provider name"))
    await answer(boot_.setup, "mockgw")
    await waitFrame(boot_.setup, (f) => f.includes("API key"))
    await answer(boot_.setup, "sk-mock")
    await waitFrame(boot_.setup, (f) => f.includes("OpenAI-compatible endpoint"))
    await answer(boot_.setup, modelsBase)

    await waitUntil(boot_.setup, () => boot_.captured.config.length > 0)

    // The credential goes to auth.json, keyless; the provider block goes to
    // codev.json — with the image declaration, without which the discovered
    // models would be text-only and attachments dropped before the request.
    expect(boot_.captured.auth).toEqual([{ providerID: "mockgw", body: { type: "api", key: "sk-mock" } }])
    expect(boot_.captured.config).toHaveLength(1)
    expect(boot_.captured.config[0]).toEqual({
      provider: {
        mockgw: {
          name: "mockgw",
          options: { baseURL: `${modelsBase}/v1` },
          models: {
            "mock-small": {
              name: "mock-small",
              attachment: true,
              modalities: { input: ["text", "image"], output: ["text"] },
              limit: { context: 200000, input: 200000, output: 65536 },
            },
            "mock-large": {
              name: "mock-large",
              attachment: true,
              modalities: { input: ["text", "image"], output: ["text"] },
              limit: { context: 200000, input: 200000, output: 65536 },
            },
          },
        },
      },
    })

    // Provider registered: the flow lands in the model picker for it (titled
    // by the provider) rather than the credential-only toast. The picker's own
    // model rendering is upstream's concern, so assert only that we reached it.
    await waitFrame(boot_.setup, (f) => f.includes("mockgw") && f.includes("Search"))
  } finally {
    models.stop(true)
    await teardown(boot_)
  }
}, 60_000)

// A provider the user disconnected earlier sits in disabled_providers, which
// outranks the rewritten block: the registry skips it and the gate reopens
// over the success toast, forever. Reconnecting must clear the flag — and only
// its own id, not another provider's opt-out.
test("reconnecting a disconnected provider clears it from disabled_providers", async () => {
  const models = Bun.serve({
    port: 0,
    fetch: () => Response.json({ data: [{ id: "mock-small" }] }),
  })
  const modelsBase = `http://127.0.0.1:${models.port}`
  let configured = false
  const provider = { id: "mockgw", name: "mockgw", models: { "mock-small": { name: "mock-small" } } }
  const boot_ = await boot(
    (url) => {
      if (url.pathname === "/config") return json({ disabled_providers: ["mockgw", "othergw"] })
      if (url.pathname === "/config/providers")
        return json(
          configured ? { providers: [provider], default: { mockgw: "mock-small" } } : { providers: [], default: {} },
        )
      if (url.pathname === "/provider")
        return json(
          configured
            ? { all: [provider], default: {}, connected: ["mockgw"] }
            : { all: [], default: {}, connected: [] },
        )
      return undefined
    },
    () => (configured = true),
  )
  try {
    await waitFrame(boot_.setup, (f) => f.includes(GATE))
    boot_.setup.mockInput.pressArrow("down") // Custom provider
    boot_.setup.mockInput.pressEnter()

    await waitFrame(boot_.setup, (f) => f.includes("Provider name"))
    await answer(boot_.setup, "mockgw")
    await waitFrame(boot_.setup, (f) => f.includes("API key"))
    await answer(boot_.setup, "sk-mock")
    await waitFrame(boot_.setup, (f) => f.includes("OpenAI-compatible endpoint"))
    await answer(boot_.setup, modelsBase)

    await waitUntil(boot_.setup, () => boot_.captured.config.length > 0)
    expect(boot_.captured.config[0].disabled_providers).toEqual(["othergw"])
  } finally {
    models.stop(true)
    await teardown(boot_)
  }
}, 60_000)

// The Windows path: ctrl+v arrives as a key event (no bracketed paste), so the
// dialog's paste command must read the clipboard itself. CR/CRLF from the
// Windows clipboard must not survive into the field.
test("ctrl+v pastes the clipboard into the API key prompt", async () => {
  const boot_ = await boot(undefined, undefined, {
    read: async () => ({ data: "sk-pasted\r\n", mime: "text/plain" }),
  })
  try {
    await waitFrame(boot_.setup, (f) => f.includes(GATE))
    boot_.setup.mockInput.pressArrow("down") // Custom provider
    boot_.setup.mockInput.pressEnter()

    await waitFrame(boot_.setup, (f) => f.includes("Provider name"))
    await answer(boot_.setup, "pastegw")
    await waitFrame(boot_.setup, (f) => f.includes("API key"))
    boot_.setup.mockInput.pressKey("v", { ctrl: true })
    await waitFrame(boot_.setup, (f) => f.includes("sk-pasted"))
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (f) => f.includes("OpenAI-compatible endpoint"))
    await answer(boot_.setup, "") // empty base URL -> credential-only

    await waitUntil(boot_.setup, () => boot_.captured.auth.length > 0)
    expect(boot_.captured.auth).toEqual([{ providerID: "pastegw", body: { type: "api", key: "sk-pasted" } }])
  } finally {
    await teardown(boot_)
  }
}, 60_000)

test("Custom provider with no base URL stores only the credential", async () => {
  const boot_ = await boot()
  try {
    await waitFrame(boot_.setup, (f) => f.includes(GATE))
    boot_.setup.mockInput.pressArrow("down") // Custom provider
    boot_.setup.mockInput.pressEnter()

    await waitFrame(boot_.setup, (f) => f.includes("Provider name"))
    await answer(boot_.setup, "credx")
    await waitFrame(boot_.setup, (f) => f.includes("API key"))
    await answer(boot_.setup, "sk-cred")
    await waitFrame(boot_.setup, (f) => f.includes("OpenAI-compatible endpoint"))
    await answer(boot_.setup, "") // empty base URL -> credential-only

    // The credential is stored; crucially, no provider block is written to
    // codev.json (that is the whole point of the credential-only terminal).
    await waitUntil(boot_.setup, () => boot_.captured.auth.length > 0)
    // Let the rest of the flow (dispose + bootstrap) settle so a config write,
    // if one were wrongly issued, would have landed.
    await waitUntil(
      boot_.setup,
      () => boot_.captured.config.length > 0 || boot_.setup.captureCharFrame().includes(GATE),
    )
    expect(boot_.captured.auth).toEqual([{ providerID: "credx", body: { type: "api", key: "sk-cred" } }])
    expect(boot_.captured.config).toHaveLength(0)
  } finally {
    await teardown(boot_)
  }
}, 60_000)
