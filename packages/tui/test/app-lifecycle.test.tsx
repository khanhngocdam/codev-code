import { expect, mock, test } from "bun:test"
import type { TuiPluginApi } from "@opencode-ai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json } from "./fixture/tui-sdk"

test("SIGHUP clears title and disposes scoped resources once", async () => {
  const setup = await createTestRenderer({ width: 80, height: 24, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const titles: string[] = []
  const setTitle = setup.renderer.setTerminalTitle.bind(setup.renderer)
  setup.renderer.setTerminalTitle = (title) => {
    titles.push(title)
    setTitle(title)
  }
  const listeners = new Set(process.listeners("SIGHUP"))
  const events = createEventSource()
  const calls = createFetch()
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  let disposes = 0

  try {
    const { run } = await import("../src/app")
    const task = Effect.runPromise(
      run({
        url: "http://test",
        directory,
        config: createTuiResolvedConfig({ plugin_enabled: {} }),
        fetch: calls.fetch,
        events: events.source,
        args: {},
        pluginHost: {
          async start() {
            started()
          },
          async dispose() {
            disposes++
          },
        },
      }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
    )
    await ready
    process.emit("SIGHUP")
    await task

    expect(setup.renderer.isDestroyed).toBe(true)
    expect(titles.at(-1)).toBe("")
    expect(disposes).toBe(1)
    expect(process.listeners("SIGHUP").every((listener) => listeners.has(listener))).toBe(true)
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
})

test("app.exit prints the session transcript and epilogue after scoped cleanup", async () => {
  const setup = await createTestRenderer({ width: 80, height: 24, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const session = {
    id: "ses_demo",
    title: "Demo session",
    slug: "demo",
    projectID: "proj_test",
    directory,
    version: "0.0.0-test",
    time: { created: 0, updated: 0 },
  }
  const calls = createFetch((url) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname === "/session/ses_demo") return json(session)
    if (url.pathname === "/session/ses_demo/message")
      return json([
        {
          info: {
            id: "msg_1",
            sessionID: "ses_demo",
            role: "user",
            agent: "build",
            model: { providerID: "anthropic", modelID: "claude-sonnet-4-20250514" },
            time: { created: 1 },
          },
          parts: [{ id: "prt_1", sessionID: "ses_demo", messageID: "msg_1", type: "text", text: "hello there" }],
        },
        {
          info: {
            id: "msg_2",
            sessionID: "ses_demo",
            role: "assistant",
            agent: "build",
            modelID: "claude-sonnet-4-20250514",
            providerID: "anthropic",
            mode: "",
            parentID: "msg_1",
            path: { cwd: directory, root: directory },
            cost: 0,
            tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 2, completed: 3 },
          },
          parts: [
            {
              id: "prt_2",
              sessionID: "ses_demo",
              messageID: "msg_2",
              type: "tool",
              callID: "call_1",
              tool: "bash",
              state: {
                status: "completed",
                input: { command: "bun test" },
                output: "ok",
                title: "bash",
                metadata: {},
                time: { start: 1, end: 2 },
              },
            },
            { id: "prt_3", sessionID: "ses_demo", messageID: "msg_2", type: "text", text: "All tests pass." },
          ],
        },
      ])
    if (url.pathname === "/session/ses_demo/todo") return json([])
    if (url.pathname === "/session/ses_demo/diff") return json([])
    if (url.pathname === "/project/proj_test/directories") return json([])
    // Register a paid model so the fork's first-run configure dialog stays closed.
    if (url.pathname === "/config/providers")
      return json({
        providers: [{ id: "test", name: "Test", models: { m1: { name: "M1", cost: { input: 1 } } } }],
        default: { test: "m1" },
      })
  })
  const originalWrite = process.stdout.write.bind(process.stdout)
  let stdout = ""
  let api: TuiPluginApi | undefined
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })

  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += String(chunk)
    return true
  }) as typeof process.stdout.write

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
          async start(input) {
            api = input.api
            started()
          },
          async dispose() {},
        },
      }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
    )

    await ready
    // Wait for the session route to mount and render the synced messages; the
    // epilogue thunk reads them from the sync store at renderer destroy.
    const start = Date.now()
    while (!setup.captureCharFrame().includes("hello there")) {
      await setup.renderOnce()
      if (Date.now() - start > 15_000)
        throw new Error("timed out waiting for the session view:\n" + setup.captureCharFrame())
      await Bun.sleep(25)
    }
    api?.keymap.dispatchCommand("app.exit")
    await task

    const plain = Bun.stripANSI(stdout)
    expect(plain).toContain("> hello there")
    expect(plain).toContain("⏺ Bash(bun test)")
    expect(plain).toContain("All tests pass.")
    expect(plain).toContain("codev -s ses_demo")
  } finally {
    process.stdout.write = originalWrite
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
})

test("app.exit.confirm requires two presses to exit", async () => {
  const setup = await createTestRenderer({ width: 80, height: 24, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const calls = createFetch()
  let api: TuiPluginApi | undefined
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
        args: {},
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
    await setup.renderOnce()

    // First press arms the confirm; the app must stay running.
    api?.keymap.dispatchCommand("app.exit.confirm")
    const settled = Symbol("settled")
    const first = await Promise.race([task.then(() => settled), Promise.resolve("pending")])
    expect(first).toBe("pending")
    expect(setup.renderer.isDestroyed).toBe(false)

    // Second press within the confirm window exits.
    api?.keymap.dispatchCommand("app.exit.confirm")
    await task
    expect(setup.renderer.isDestroyed).toBe(true)
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
})
