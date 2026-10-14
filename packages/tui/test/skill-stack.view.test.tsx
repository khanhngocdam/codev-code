import { expect, mock, test } from "bun:test"
import type { TuiPluginApi, TuiSlotPlugin } from "@opencode-ai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Global } from "@opencode-ai/core/global"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json, worktree, type FetchHandler } from "./fixture/tui-sdk"

// Fork: `/stacks` end to end — browse, choose a scope and agents, see the
// conflict prompt, install, and have the server's instance refreshed — against
// a fetch fixture standing in for the server's v2.skillhub routes.

const location = { directory, project: { id: "proj_test", directory: worktree } }

const session = {
  id: "ses_stack",
  title: "Demo session",
  slug: "stack",
  projectID: "proj_test",
  directory,
  version: "0.0.0-test",
  time: { created: 1, updated: 1 },
}

const card = {
  id: "ns-1",
  slug: "data-eng",
  name: "Data Engineering",
  description: "Everything a data team needs",
  owner: { username: "ann" },
  memberCount: 4,
  skillCount: 2,
  updatedAt: null,
  skills: [],
  previewTruncated: false,
}

const prepared = {
  stagingID: "staging_1",
  slug: "data-eng",
  name: "Data Engineering",
  skills: [
    {
      name: "dbt-helper",
      files: 1,
      bytes: 10,
      destinations: [`${worktree}/.claude/skills/dbt-helper`],
      conflict: false,
    },
    { name: "pg-tuner", files: 2, bytes: 20, destinations: [`${worktree}/.claude/skills/pg-tuner`], conflict: true },
  ],
  conflicts: ["pg-tuner"],
  skipped: [],
  totalBytes: 30,
  expiresAt: Date.now() + 600_000,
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

// Boots the real app with a configured provider (so the setup gate stays
// closed) and the sidebar registered (so the chat settles and paints its
// footer, which is how the test knows the app is ready for a command).
async function boot(override: FetchHandler) {
  const setup = await createTestRenderer({ width: 100, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const events = createEventSource()
  const calls = createFetch((url, method) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname.startsWith(`/session/${session.id}/message`)) return json([])
    if (url.pathname === `/session/${session.id}`) return json(session)
    if (url.pathname === "/project/proj_test/directories") return json([])
    if (url.pathname === "/config/providers")
      return json({
        providers: [{ id: "test", name: "Test", models: { m1: { name: "M1", cost: { input: 1 } } } }],
        default: { test: "m1" },
      })
    return override(url, method)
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
      args: { continue: true },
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
  return { setup, task, api: () => api }
}

test("/stacks browses, asks about conflicts, installs, and refreshes the instance", async () => {
  const seen = { disposed: 0, discarded: 0 }
  const boot_ = await boot((url, method) => {
    if (url.pathname === "/api/skillhub/stack" && method === "GET")
      return json({
        location,
        data: { items: [card], pagination: { page: 1, limit: 50, total: 1, totalPages: 1 }, totalStacks: 1 },
      })
    if (url.pathname === "/api/skillhub/stack/data-eng/prepare" && method === "POST")
      return json({ location, data: prepared })
    if (url.pathname === "/api/skillhub/stack/install" && method === "POST")
      return json({
        location,
        data: {
          slug: "data-eng",
          mode: "skip-existing",
          installed: [{ name: "dbt-helper", dir: `${worktree}/.claude/skills/dbt-helper`, placements: [] }],
          skipped: [{ name: "pg-tuner", reason: "already installed" }],
          failed: [],
        },
      })
    if (url.pathname.startsWith("/api/skillhub/stack/staging/") && method === "DELETE") {
      seen.discarded++
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/instance/dispose") {
      seen.disposed++
      return json(true)
    }
    return undefined
  })
  try {
    await waitFrame(boot_.setup, (frame) => frame.includes("ctrl+p commands"))

    boot_.api()?.keymap.dispatchCommand("prompt.stacks")
    await waitFrame(boot_.setup, (frame) => frame.includes("Skill Stacks") && frame.includes("Data Engineering"))

    // Pick the stack → scope → agent preset (the first option each time).
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (frame) => frame.includes("Install Data Engineering to:"))
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (frame) => frame.includes("Install for which agents?"))
    boot_.setup.mockInput.pressEnter()

    // prepare reported one collision, so the flow stops to ask.
    await waitFrame(boot_.setup, (frame) => frame.includes("already installed") && frame.includes("pg-tuner"))
    boot_.setup.mockInput.pressEnter()

    const frame = await waitFrame(boot_.setup, (frame) => frame.includes("Skill Stack installed"))
    // The toast wraps at the frame width and the rows to its left (the prompt
    // box) interleave with it in a captured frame, so the wrapped halves are
    // asserted separately with runs of whitespace collapsed.
    const toast = frame.replace(/\s+/g, " ")
    expect(toast).toContain("Installed 1 of 2 skill(s) from Data Engineering, 1")
    expect(toast).toContain("skipped")
    expect(seen.disposed).toBe(1)
    expect(seen.discarded).toBe(0)
  } finally {
    boot_.api()?.keymap.dispatchCommand("app.exit")
    await boot_.task
    if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
    mock.restore()
  }
})

test("escaping the conflict prompt discards the staging instead of installing", async () => {
  const seen = { installed: 0, discarded: 0 }
  const boot_ = await boot((url, method) => {
    if (url.pathname === "/api/skillhub/stack" && method === "GET")
      return json({
        location,
        data: { items: [card], pagination: { page: 1, limit: 50, total: 1, totalPages: 1 }, totalStacks: 1 },
      })
    if (url.pathname === "/api/skillhub/stack/data-eng/prepare" && method === "POST")
      return json({ location, data: prepared })
    if (url.pathname === "/api/skillhub/stack/install") {
      seen.installed++
      return json({
        location,
        data: { slug: "data-eng", mode: "skip-existing", installed: [], skipped: [], failed: [] },
      })
    }
    if (url.pathname === "/api/skillhub/stack/staging/staging_1" && method === "DELETE") {
      seen.discarded++
      return new Response(null, { status: 204 })
    }
    return undefined
  })
  try {
    await waitFrame(boot_.setup, (frame) => frame.includes("ctrl+p commands"))
    boot_.api()?.keymap.dispatchCommand("prompt.stacks")
    await waitFrame(boot_.setup, (frame) => frame.includes("Data Engineering"))
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (frame) => frame.includes("Install Data Engineering to:"))
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (frame) => frame.includes("Install for which agents?"))
    boot_.setup.mockInput.pressEnter()
    await waitFrame(boot_.setup, (frame) => frame.includes("already installed"))

    boot_.setup.mockInput.pressEscape()
    await waitFrame(boot_.setup, (frame) => !frame.includes("already installed"))
    // The discard is fire-and-forget; give it a turn to reach the fixture.
    const start = Date.now()
    while (seen.discarded === 0 && Date.now() - start < 5_000) await Bun.sleep(25)
    expect(seen.discarded).toBe(1)
    expect(seen.installed).toBe(0)
  } finally {
    boot_.api()?.keymap.dispatchCommand("app.exit")
    await boot_.task
    if (!boot_.setup.renderer.isDestroyed) boot_.setup.renderer.destroy()
    mock.restore()
  }
})
