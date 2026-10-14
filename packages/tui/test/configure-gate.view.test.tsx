import { expect, mock, test } from "bun:test"
import type { TuiPluginApi, TuiSlotPlugin } from "@opencode-ai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json, worktree, type FetchHandler } from "./fixture/tui-sdk"

const GATE = "Configure CoDev Code"

// A listed session so the chat view has something to render in the configured case.
const session = {
  id: "ses_gate",
  title: "Demo session",
  slug: "gate",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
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

// Boots the real app against a fetch fixture and hands back the running task,
// the render harness, and the plugin api. `registerSidebar` mirrors the real
// host wiring so the chat view actually paints (needed to assert the gate is
// absent in the configured case); the gate itself is a dialog overlay and
// paints without it.
async function boot(options: { override?: FetchHandler; registerSidebar?: boolean }) {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const calls = createFetch(options.override, events)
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
      fetch: calls.fetch,
      events: events.source,
      args: { continue: true },
      pluginHost: {
        async start(input) {
          if (options.registerSidebar) {
            const hostSlots = input.runtime.setupSlots(input.api)
            const { createBuiltinPlugins } = await import("../src/feature-plugins/builtins")
            const sidebar = createBuiltinPlugins({ experimentalEventSystem: false }).filter((plugin) =>
              plugin.id.startsWith("internal:sidebar-"),
            )
            for (const plugin of sidebar) {
              const scoped = {
                ...input.api,
                slots: {
                  register: (registration: TuiSlotPlugin) => {
                    hostSlots.register({ ...registration, id: plugin.id })
                    return plugin.id
                  },
                },
              } as typeof input.api
              await plugin.tui(scoped, undefined, {} as never)
            }
          }
          api = input.api
          started()
        },
        async dispose() {},
      },
    }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
  )
  await ready
  return { setup, task, events, api: () => api }
}

test("forced gate opens on an unconfigured startup", async () => {
  const boot_ = await boot({})
  try {
    // No provider is registered (default fixture), so useConnected() is false
    // and the invariant opens the gate on top of the empty chat.
    await waitFrame(boot_.setup, (frame) => frame.includes(GATE))
  } finally {
    boot_.api()?.keymap.dispatchCommand("app.exit")
    await boot_.task
    if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
    mock.restore()
  }
})

test("escaping the Connect-provider dialog bounces back to the gate", async () => {
  const boot_ = await boot({})
  try {
    await waitFrame(boot_.setup, (frame) => frame.includes(GATE))

    // Selecting the gate's "Connect provider" option runs exactly this: replace
    // the gate with upstream's (dismissable) connect dialog.
    boot_.api()?.keymap.dispatchCommand("provider.connect")
    await waitFrame(boot_.setup, (frame) => frame.includes("Connect a provider") && !frame.includes(GATE))

    // Escape empties the dialog stack; still unconfigured, so the invariant
    // re-opens the gate instead of leaving the user in an unconfigured chat.
    boot_.setup.mockInput.pressEscape()
    await waitFrame(boot_.setup, (frame) => frame.includes(GATE) && !frame.includes("Connect a provider"))
  } finally {
    boot_.api()?.keymap.dispatchCommand("app.exit")
    await boot_.task
    if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
    mock.restore()
  }
})

test("a configured provider keeps the gate closed", async () => {
  const boot_ = await boot({
    registerSidebar: true,
    override(url) {
      if (url.pathname === "/session") return json([session])
      if (url.pathname.startsWith(`/session/${session.id}/message`)) return json([])
      if (url.pathname === `/session/${session.id}`) return json(session)
      if (url.pathname === "/project/proj_test/directories") return json([])
      // A paid model registers a real provider, so useConnected() is true.
      if (url.pathname === "/config/providers")
        return json({
          providers: [{ id: "test", name: "Test", models: { m1: { name: "M1", cost: { input: 1 } } } }],
          default: { test: "m1" },
        })
      return undefined
    },
  })
  try {
    // Reaching the chat footer proves sync completed and the app settled; the
    // gate must never have opened over it.
    const frame = await waitFrame(boot_.setup, (f) => f.includes("ctrl+p commands"))
    expect(frame).not.toContain(GATE)
  } finally {
    boot_.api()?.keymap.dispatchCommand("app.exit")
    await boot_.task
    if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
    mock.restore()
  }
}, 60_000)
