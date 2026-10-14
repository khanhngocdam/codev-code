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

test("@ mention popup lists files before references and agents", async () => {
  const setup = await createTestRenderer({ width: 80, height: 24, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  // Listed session that the -c resolver navigates to during bootstrap.
  const session = {
    id: "ses_test",
    title: "Demo session",
    slug: "test",
    projectID: "proj_test",
    directory,
    version: "0.0.0-test",
    time: { created: 1, updated: 1 },
  }
  const calls = createFetch((url) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname.startsWith("/session/ses_test/message")) return json([])
    if (url.pathname === "/session/ses_test/todo") return json([])
    if (url.pathname === "/session/ses_test/diff") return json([])
    if (url.pathname === "/session/ses_test") return json(session)
    if (url.pathname === "/project/proj_test/directories") return json([])
    if (url.pathname === "/api/fs/find")
      return json({
        location: { directory, project: { id: "proj_test", directory } },
        data: [{ path: "src/alpha.ts", type: "file" }],
      })
    if (url.pathname === "/api/reference")
      return json({
        location: { directory, project: { id: "proj_test", directory } },
        data: [{ name: "docs", path: "/docs", source: { type: "local", path: "/docs" } }],
      })
    if (url.pathname === "/agent") return json([{ name: "reviewer", mode: "subagent", permission: {}, options: {} }])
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
    await waitForFrame(setup, (frame) => frame.includes("Ask anything"))

    setup.mockInput.typeText("@")
    // A bare "@" (empty query) must fetch files: the resource tracks menu
    // visibility, and the popup lists files, then references, then agents.
    const frame = await waitForFrame(setup, (f) => f.includes("src/alpha.ts") && f.includes("@reviewer"))

    // The popup is height-capped by the space above the prompt, so keep the
    // option list small enough that every row is visible.
    const rows = ["src/alpha.ts", "@docs", "@reviewer"]
    for (const row of rows) {
      expect(frame).toContain(row)
    }
    expect(rows.map((row) => frame.indexOf(row))).toEqual(
      rows.map((row) => frame.indexOf(row)).toSorted((a, b) => a - b),
    )

    process.emit("SIGHUP")
    await task
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
}, 30_000)
