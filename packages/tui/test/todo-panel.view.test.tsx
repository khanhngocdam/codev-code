import { expect, mock, test } from "bun:test"
import type { TuiPluginApi, TuiSlotPlugin } from "@opencode-ai/plugin/tui"
import type { GlobalEvent } from "@opencode-ai/sdk/v2"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json, worktree } from "./fixture/tui-sdk"

// Listed session that the -c resolver navigates to during bootstrap.
const session = {
  id: "ses_todopanel",
  title: "Todo panel session",
  slug: "todopanel",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
}

const todos = (statuses: string[]) =>
  statuses.map((status, index) => ({ content: `task ${index + 1}`, status, priority: "medium" }))

function todoEvent(list: ReturnType<typeof todos>): GlobalEvent {
  return {
    directory,
    project: "proj_test",
    payload: {
      id: `evt_todo_${list.length}`,
      type: "todo.updated",
      properties: { sessionID: session.id, todos: list },
    },
  }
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

test("todo panel windows around the active item and tracks live updates", async () => {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "tui-todo-panel-kv-"))
  const events = createEventSource()
  const calls = createFetch((url) => {
    // Sandbox kv.json writes.
    if (url.pathname === "/path") return json({ home: "", state, config: "", worktree, directory })
    if (url.pathname === "/session") return json([session])
    if (url.pathname.startsWith(`/session/${session.id}/message`)) return json([])
    if (url.pathname === `/session/${session.id}/todo`)
      return json(todos(["completed", "completed", "completed", "in_progress", "pending", "pending"]))
    if (url.pathname === `/session/${session.id}/diff`) return json([])
    if (url.pathname === `/session/${session.id}`) return json(session)
    if (url.pathname === "/project/proj_test/directories") return json([])
    // Register a paid model so the fork's first-run configure dialog stays closed.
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
          // The session view renders through plugin slots; nothing paints
          // until the slot registry is set up, and the sidebar sections are
          // builtin plugins the real host would register.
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

    // Hydrated: in_progress at index 3 of 6 windows to tasks 3-6 with one
    // completed item of context; the first two completed items are hidden.
    const hinted = await waitFrame(setup, (frame) => frame.includes("3 of 6 finished · ctrl+b to show full TODO"))
    expect(hinted).toContain("task 3")
    expect(hinted).toContain("task 6")
    expect(hinted).not.toContain("task 1")
    // No session.status event was emitted, so the session is idle and the
    // spinner is parked on its static most-pointed frame.
    expect(hinted).toContain("✺ 3 of 6 finished")

    // Progress moves the window: with 7 items and the active one second to
    // last, the window clamps to the last four items.
    events.emit(
      todoEvent(todos(["completed", "completed", "completed", "completed", "completed", "in_progress", "pending"])),
    )
    const shifted = await waitFrame(setup, (frame) => frame.includes("5 of 7 finished · ctrl+b to show full TODO"))
    expect(shifted).toContain("task 7")
    expect(shifted).not.toContain("task 3")

    // Completing everything hides the panel.
    events.emit(todoEvent(todos(["completed", "completed"])))
    await waitFrame(setup, (frame) => frame.includes("ctrl+p commands") && !frame.includes("to show full TODO"))

    // A fresh single-item list uses the singular remaining form.
    events.emit(todoEvent(todos(["pending"])))
    await waitFrame(setup, (frame) => frame.includes("still 1 item in the TODO list · ctrl+b to show full TODO"))

    api?.keymap.dispatchCommand("app.exit")
    await task
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
    await fs.rm(state, { recursive: true, force: true })
  }
}, 60_000)
