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

// A retry part is the durable record of a provider hiccup (see processor.ts's
// SessionRetry.policy set callback); the TUI used to drop it on the floor, so
// a turn that recovered after a retry looked like nothing ever went wrong.
test("assistant transcript renders persisted retry parts before the reply", async () => {
  // Wide enough that the retry line does not wrap.
  const setup = await createTestRenderer({ width: 120, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const session = {
    id: "ses_retry",
    title: "Retry session",
    slug: "retry",
    projectID: "proj_test",
    directory,
    version: "0.0.0-test",
    time: { created: 1, updated: 1 },
  }
  const calls = createFetch((url) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname === `/session/${session.id}`) return json(session)
    if (url.pathname === "/agent") return json([{ name: "build", mode: "primary" }])
    if (url.pathname === `/session/${session.id}/message`)
      return json([
        {
          info: {
            id: "msg_1",
            sessionID: session.id,
            role: "user",
            agent: "build",
            model: { providerID: "test", modelID: "m1" },
            time: { created: 1000 },
          },
          parts: [{ id: "prt_1", sessionID: session.id, messageID: "msg_1", type: "text", text: "hello there" }],
        },
        {
          info: {
            id: "msg_2",
            sessionID: session.id,
            role: "assistant",
            agent: "build",
            mode: "build",
            parentID: "msg_1",
            modelID: "m1",
            providerID: "test",
            finish: "stop",
            path: { cwd: directory, root: directory },
            cost: 0,
            tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 2000, completed: 2600 },
          },
          parts: [
            // The hiccup persisted mid-turn, before the reply the retry produced.
            {
              id: "prt_2a",
              sessionID: session.id,
              messageID: "msg_2",
              type: "retry",
              attempt: 1,
              error: {
                name: "APIError",
                data: { message: "Connection to the provider was interrupted", isRetryable: true },
              },
              time: { created: 2100 },
            },
            { id: "prt_2b", sessionID: session.id, messageID: "msg_2", type: "text", text: "All good." },
          ],
        },
      ])
    if (url.pathname === `/session/${session.id}/todo`) return json([])
    if (url.pathname === `/session/${session.id}/diff`) return json([])
    if (url.pathname === "/project/proj_test/directories") return json([])
    // A paid model keeps the fork's first-run configure dialog closed.
    if (url.pathname === "/config/providers")
      return json({
        providers: [
          {
            id: "test",
            name: "Test",
            models: { m1: { name: "M1", cost: { input: 1 }, limit: { context: 200_000, output: 8_192 } } },
          },
        ],
        default: { test: "m1" },
      })
    return undefined
  })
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

    const frame = await waitForFrame(setup, (f) => f.includes("All good."))
    expect(frame).toContain("Retried (attempt #1) · Connection to the provider was interrupted")

    const rows = frame.split("\n")
    const retry = rows.findIndex((row) => row.includes("Retried (attempt #1)"))
    const reply = rows.findIndex((row) => row.includes("All good."))
    expect(retry).toBeGreaterThan(-1)
    expect(reply).toBeGreaterThan(retry)

    process.emit("SIGHUP")
    await task
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
}, 30_000)
