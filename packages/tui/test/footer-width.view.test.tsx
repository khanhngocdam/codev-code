import { expect, mock, test } from "bun:test"
import type { GlobalEvent } from "@opencode-ai/sdk/v2"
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

const session = {
  id: "ses_footer",
  title: "Footer session",
  slug: "footer",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
  cost: 123.45,
}

// Twelve modified files so the fork's sidebar hint reads "12 modified files".
const diffs = Array.from({ length: 12 }, (_, index) => ({
  file: `packages/core/src/file-${index}.ts`,
  added: 3,
  removed: 1,
  status: "modified",
}))

// The busy footer carries spinner + interrupt hint + modified-file count +
// context/cost. It sheds the palette hint below 108 columns and the file count
// below 88 so the row never wraps; the interrupt hint always survives. The
// right slot fits both the key hints and context/cost from 120 columns up;
// narrower it shows the hints while idle and usage while busy.
async function footerRow(width: number, opts?: { idle?: boolean }) {
  const setup = await createTestRenderer({ width, height: 24, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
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
          parts: [{ id: "prt_1", sessionID: session.id, messageID: "msg_1", type: "text", text: "hello" }],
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
            cost: 123.45,
            tokens: { input: 1_200_000, output: 34_567, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 2000, completed: 2600 },
          },
          parts: [{ id: "prt_2", sessionID: session.id, messageID: "msg_2", type: "text", text: "working" }],
        },
      ])
    if (url.pathname === `/session/${session.id}/todo`) return json([])
    if (url.pathname === `/session/${session.id}/diff`) return json(diffs)
    if (url.pathname === "/project/proj_test/directories") return json([])
    if (url.pathname === "/config/providers")
      return json({
        providers: [
          {
            id: "test",
            name: "Test",
            models: { m1: { name: "M1", cost: { input: 1 }, limit: { context: 1_260_000, output: 8_192 } } },
          },
        ],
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
          async start(input) {
            input.runtime.setupSlots(input.api)
            started()
          },
          async dispose() {},
        },
      }).pipe(Effect.provide(AppNodeBuilder.build(Global.node))),
    )
    await ready
    await waitForFrame(setup, (frame) => frame.includes("Baked for"))
    if (!opts?.idle) {
      const busy: GlobalEvent = {
        directory,
        project: "proj_test",
        payload: {
          id: "evt_busy",
          type: "session.status",
          properties: { sessionID: session.id, status: { type: "busy" } },
        },
      }
      events.emit(busy)
    }
    // Idle rows anchor on the always-shown "tab agents" hint instead.
    const marker = opts?.idle ? "agents" : "interrupt"
    const frame = await waitForFrame(setup, (f) => f.includes(marker))
    const rows = frame.split("\n").map((line) => line.replace(/\s+$/, ""))
    process.emit("SIGHUP")
    await task
    return rows[rows.findLastIndex((line) => line.includes(marker))]
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
  }
}

test("busy footer keeps every hint on a wide terminal", async () => {
  const row = await footerRow(120)
  expect(row).toContain("interrupt")
  expect(row).toContain("modified files")
  expect(row).toContain("commands")
  // Wide enough for the key hints and the usage readout together.
  expect(row).toContain("agents")
  expect(row).toContain("modes")
  expect(row).toContain("$123.45")
  expect(row.length).toBeLessThanOrEqual(120)
}, 30_000)

test("busy footer sheds the palette hint at 100 columns", async () => {
  const row = await footerRow(100)
  expect(row).toContain("interrupt")
  expect(row).toContain("modified files")
  expect(row).not.toContain("commands")
  // Narrow + busy: usage wins the right slot, the key hints go.
  expect(row).not.toContain("agents")
  expect(row).toContain("$123.45")
  expect(row.length).toBeLessThanOrEqual(100)
}, 30_000)

test("busy footer sheds the modified-file count at 80 columns", async () => {
  const row = await footerRow(80)
  expect(row).toContain("interrupt")
  expect(row).not.toContain("modified files")
  expect(row).not.toContain("commands")
  expect(row).not.toContain("agents")
  // Still one line: the row that carries the interrupt hint also carries usage.
  expect(row).toContain("$123.45")
  expect(row.length).toBeLessThanOrEqual(80)
}, 30_000)

test("idle footer shows key hints and usage on a wide terminal", async () => {
  const row = await footerRow(120, { idle: true })
  expect(row).toContain("modes")
  expect(row).toContain("agents")
  expect(row).toContain("commands")
  expect(row).toContain("$123.45")
  expect(row.length).toBeLessThanOrEqual(120)
}, 30_000)

test("idle footer keeps key hints over usage at 80 columns", async () => {
  const row = await footerRow(80, { idle: true })
  expect(row).toContain("modes")
  expect(row).toContain("agents")
  expect(row).not.toContain("$123.45")
  expect(row.length).toBeLessThanOrEqual(80)
}, 30_000)
