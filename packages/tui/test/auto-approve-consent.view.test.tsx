import { expect, mock, test } from "bun:test"
import type { TuiPluginApi, TuiSlotPlugin } from "@opencode-ai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json, worktree } from "./fixture/tui-sdk"

const DIALOG = "Auto-approve Permissions"
const MANUAL = /Build\s+manual/
const AUTO = /Build\s+auto\b/

const session = {
  id: "ses_auto",
  title: "Demo session",
  slug: "auto",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
}

// A primary agent so the prompt footer renders the agent name plus the
// permission-mode badge, and a paid model so the configure gate stays closed.
const agent = { name: "build", mode: "primary", permission: {}, options: {} }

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

// The rendered color of the first span containing `needle`; a styled word is
// its own span, so this is how "dangerous is red" is checked.
function colorOf(setup: Awaited<ReturnType<typeof createTestRenderer>>, needle: string) {
  const span = setup
    .captureSpans()
    .lines.flatMap((line) => line.spans)
    .find((span) => span.text.includes(needle))
  if (!span) throw new Error(`no span containing ${JSON.stringify(needle)}`)
  return span.fg
}

// `plain` is unstyled text from the same message, so the check is "this word is
// red" rather than "the whole message happens to be".
function expectDangerIsRed(setup: Awaited<ReturnType<typeof createTestRenderer>>, plain: string) {
  const danger = colorOf(setup, "dangerous")
  expect(danger.r).toBeGreaterThan(danger.g)
  expect(danger.r).toBeGreaterThan(danger.b)
  expect(danger).not.toEqual(colorOf(setup, plain))
}

// Boots the real app with `--auto` against a fetch fixture; the sidebar
// builtins are registered so the chat view (and its footer badge) paints.
async function boot() {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const calls = createFetch((url) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname.startsWith(`/session/${session.id}/message`)) return json([])
    if (url.pathname === `/session/${session.id}`) return json(session)
    if (url.pathname === "/project/proj_test/directories") return json([])
    if (url.pathname === "/agent") return json([agent])
    if (url.pathname === "/api/agent")
      return json({ location: { directory, project: { id: "proj_test", directory: worktree } }, data: [agent] })
    if (url.pathname === "/config/providers")
      return json({
        providers: [{ id: "test", name: "Test", models: { m1: { name: "M1", cost: { input: 1 } } } }],
        default: { test: "m1" },
      })
    return undefined
  }, events)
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
      args: { continue: true, auto: true },
      pluginHost: {
        async start(input) {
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
          api = input.api
          started()
        },
        async dispose() {},
      },
    }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
  )
  await ready
  return {
    setup,
    task,
    api: () => api,
    async stop() {
      api?.keymap.dispatchCommand("app.exit")
      await task
      if (!setup.renderer.isDestroyed) setup.renderer.destroy()
      mock.restore()
    },
  }
}

test("--auto asks for consent and stays manual until it is given", async () => {
  const boot_ = await boot()
  try {
    const frame = await waitFrame(boot_.setup, (f) => f.includes(DIALOG) && f.includes("Confirm"))
    // The warning has to name the risk in red, and the mode must not flip
    // before the user answers.
    expect(frame).toContain("dangerous")
    expectDangerIsRed(boot_.setup, "Permission requests")
    expect(frame).toMatch(MANUAL)
    expect(frame).not.toMatch(AUTO)
  } finally {
    await boot_.stop()
  }
}, 60_000)

test("return at the consent dialog declines because it opens on cancel", async () => {
  const boot_ = await boot()
  try {
    await waitFrame(boot_.setup, (f) => f.includes(DIALOG) && f.includes("Confirm"))

    // No arrow keys: a stray return must land on cancel, leaving manual mode
    // and showing no warning toast.
    boot_.setup.mockInput.pressEnter()
    const frame = await waitFrame(boot_.setup, (f) => !f.includes(DIALOG))
    expect(frame).toMatch(MANUAL)
    expect(frame).not.toMatch(AUTO)
    expect(frame).not.toContain("dangerous")
  } finally {
    await boot_.stop()
  }
}, 60_000)

test("confirming enables auto-approve, warns, and is remembered for the run", async () => {
  const boot_ = await boot()
  try {
    await waitFrame(boot_.setup, (f) => f.includes(DIALOG) && f.includes("Confirm"))

    boot_.setup.mockInput.pressArrow("right")
    boot_.setup.mockInput.pressEnter()
    const enabled = await waitFrame(boot_.setup, (f) => AUTO.test(f) && !f.includes("Confirm"))
    // The dialog is gone, so the surviving warning is the toast: the short
    // one-liner, not a replay of the dialog's message.
    expect(enabled).toContain("Auto-approve is on")
    expect(enabled).not.toContain("Permission requests")
    expectDangerIsRed(boot_.setup, "Auto-approve is on")

    // Disabling goes straight through, and re-enabling no longer asks: consent
    // is remembered for the rest of the run. The toast reuses the dialog title,
    // so "Confirm" (a button, dialog-only) is what proves no dialog reopened.
    boot_.api()?.keymap.dispatchCommand("permission.mode")
    const disabled = await waitFrame(boot_.setup, (f) => MANUAL.test(f))
    expect(disabled).not.toContain("Confirm")

    boot_.api()?.keymap.dispatchCommand("permission.mode")
    const reenabled = await waitFrame(boot_.setup, (f) => AUTO.test(f))
    expect(reenabled).not.toContain("Confirm")
  } finally {
    await boot_.stop()
  }
}, 60_000)
