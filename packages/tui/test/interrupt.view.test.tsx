import { expect, mock, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json } from "./fixture/tui-sdk"

async function waitForFrame(setup: Awaited<ReturnType<typeof createTestRenderer>>, fn: (frame: string) => boolean) {
  const start = Date.now()
  while (true) {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (fn(frame)) return frame
    if (Date.now() - start > 15_000) throw new Error("timed out waiting for frame:\n" + frame)
    await Bun.sleep(25)
  }
}

// The app is booted on a session the server already reports as busy, so ctrl+c
// hits the running-session branch without driving a real provider turn.
test("ctrl+c clears a prompt draft, then interrupts a busy session on the first press", async () => {
  // Wide enough that the footer keeps "esc interrupt" on one line.
  const setup = await createTestRenderer({ width: 120, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const session = {
    id: "ses_test",
    title: "Demo session",
    slug: "test",
    projectID: "proj_test",
    directory,
    version: "0.0.0-test",
    time: { created: 1, updated: 1 },
  }
  const aborts: string[] = []
  const calls = createFetch((url, method) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname === "/session/status") return json({ ses_test: { type: "busy" } })
    if (url.pathname === "/session/ses_test/abort" && method === "POST") {
      aborts.push(url.pathname)
      return json(true)
    }
    if (url.pathname.startsWith("/session/ses_test/message")) return json([])
    if (url.pathname === "/session/ses_test/todo") return json([])
    if (url.pathname === "/session/ses_test/diff") return json([])
    if (url.pathname === "/session/ses_test") return json(session)
    if (url.pathname === "/project/proj_test/directories") return json([])
    // Register a paid model so the fork's first-run configure dialog stays
    // closed and focus remains on the prompt.
    if (url.pathname === "/config/providers")
      return json({
        providers: [{ id: "test", name: "Test", models: { m1: { name: "M1", cost: { input: 1 } } } }],
        default: { test: "m1" },
      })
    return undefined
  }, events)
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })

  try {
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
          // The session prompt is a slot default; the slot view renders
          // nothing until the slot registry is set up.
          async start(input) {
            input.runtime.setupSlots(input.api)
            started()
          },
          async dispose() {},
        },
      }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
    )
    await ready

    // The busy footer advertises the escape interrupt; ctrl+c still works, it is
    // just not the one on show.
    await waitForFrame(setup, (frame) => frame.includes("esc interrupt"))

    // A draft takes precedence: the first ctrl+c only clears the prompt.
    setup.mockInput.typeText("draft")
    await waitForFrame(setup, (frame) => frame.includes("draft"))
    setup.mockInput.pressKey("c", { ctrl: true })
    await waitForFrame(setup, (frame) => !frame.includes("draft"))
    expect(aborts).toEqual([])

    // With the prompt empty, ctrl+c aborts on a single press.
    setup.mockInput.pressKey("c", { ctrl: true })
    await waitForFrame(setup, () => aborts.length > 0)
    expect(aborts).toEqual(["/session/ses_test/abort"])

    // The exit confirm stays disarmed: ctrl+c must not start quitting the app
    // while the session is running.
    expect(setup.captureCharFrame()).not.toContain("again to exit")
    expect(setup.renderer.isDestroyed).toBe(false)

    process.emit("SIGHUP")
    await task
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
}, 30_000)
