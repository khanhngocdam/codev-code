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
  id: "ses_hint",
  title: "Demo session",
  slug: "hint",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
}

const todos = (statuses: string[]) =>
  statuses.map((status, index) => ({ content: `task ${index + 1}`, status, priority: "medium" }))

const diff = (files: string[]) =>
  files.map((file) => ({ file, additions: 1, deletions: 1, status: "modified" as const, patch: "" }))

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

function diffEvent(list: ReturnType<typeof diff>): GlobalEvent {
  return {
    directory,
    project: "proj_test",
    payload: {
      id: `evt_diff_${list.length}`,
      type: "session.diff",
      properties: { sessionID: session.id, diff: list },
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

test("prompt footer hints hidden-sidebar todos and files, live and toggle-aware", async () => {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "tui-hint-kv-"))
  const events = createEventSource()
  const calls = createFetch((url) => {
    // Sandbox kv.json writes.
    if (url.pathname === "/path") return json({ home: "", state, config: "", worktree, directory })
    if (url.pathname === "/session") return json([session])
    if (url.pathname.startsWith(`/session/${session.id}/message`)) return json([])
    if (url.pathname === `/session/${session.id}/todo`) return json(todos(["in_progress", "pending", "completed"]))
    if (url.pathname === `/session/${session.id}/diff`) return json(diff(["a.txt"]))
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

    // Hydrated: the files-only hint plus the todo panel above the prompt.
    const hinted = await waitFrame(
      setup,
      (frame) =>
        frame.includes("ctrl+b 1 modified file") && frame.includes("1 of 3 finished · ctrl+b to show full TODO"),
    )
    expect(hinted).not.toContain("Modified Files")

    // Toggle via the command layer (raw keypresses can be swallowed by prompt
    // state leaked from a prior full-app test in this process; the ctrl+b ->
    // session.sidebar.toggle mapping is asserted in routes/sidebar-hint.test.ts).
    api?.keymap.dispatchCommand("session.sidebar.toggle")
    const open = await waitFrame(setup, (frame) => frame.includes("Modified Files"))
    expect(open).toContain("a.txt")
    expect(open).not.toContain("to show full TODO")

    // Toggling again hides the sidebar; the hint and the panel return.
    api?.keymap.dispatchCommand("session.sidebar.toggle")
    await waitFrame(setup, (frame) => frame.includes("to show full TODO") && !frame.includes("Modified Files"))

    // Live updates: completing every todo hides the panel but keeps the hint.
    events.emit(todoEvent(todos(["completed", "completed", "completed"])))
    await waitFrame(setup, (frame) => frame.includes("ctrl+b 1 modified file") && !frame.includes("to show full TODO"))

    // Clearing the diff removes the hint entirely.
    events.emit(diffEvent([]))
    await waitFrame(setup, (frame) => frame.includes("ctrl+p commands") && !frame.includes("ctrl+b 1 modified file"))

    api?.keymap.dispatchCommand("app.exit")
    await task
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
    await fs.rm(state, { recursive: true, force: true })
  }
}, 60_000)
