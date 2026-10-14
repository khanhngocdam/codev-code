import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStackInstallModel, type StackInstallDeps, type StackInstallTarget } from "./stack-install-model"

const target: StackInstallTarget = { slug: "data-eng", scope: "project", agents: ["codev"], directory: "/proj" }

function prepared(conflicts: string[]) {
  return {
    stagingID: "staging_1",
    slug: "data-eng",
    name: "Data Engineering",
    skills: [
      { name: "dbt-helper", files: 1, bytes: 10, destinations: ["/proj/.claude/skills/dbt-helper"], conflict: false },
      { name: "pg-tuner", files: 2, bytes: 20, destinations: ["/proj/.claude/skills/pg-tuner"], conflict: true },
    ],
    conflicts,
    skipped: [],
    totalBytes: 30,
    expiresAt: Date.now() + 600_000,
  }
}

const outcome = {
  slug: "data-eng",
  mode: "skip-existing" as const,
  installed: [{ name: "dbt-helper", dir: "/proj/.claude/skills/dbt-helper", placements: [] }],
  skipped: [{ name: "pg-tuner", reason: "already installed" }],
  failed: [],
}

function harness(overrides: Partial<StackInstallDeps> = {}) {
  const calls = { install: [] as unknown[], discard: [] as unknown[], refresh: [] as unknown[] }
  const deps: StackInstallDeps = {
    prepare: async () => ({ ok: true, value: prepared([]) }),
    install: async (input) => {
      calls.install.push(input)
      return { ok: true, value: outcome }
    },
    discard: async (input) => {
      calls.discard.push(input)
    },
    refresh: async (directory) => {
      calls.refresh.push(directory)
    },
    ...overrides,
  }
  return { calls, model: createRoot(() => createStackInstallModel(deps)) }
}

describe("stack install model", () => {
  test("installs straight through when nothing collides, then refreshes the instance", async () => {
    const { model, calls } = harness()
    await model.prepare(target)
    expect(model.state.phase).toBe("done")
    expect(calls.install).toEqual([{ stagingID: "staging_1", mode: "skip-existing", directory: "/proj" }])
    expect(calls.refresh).toEqual(["/proj"])
    expect(model.state.outcome?.installed.map((s) => s.name)).toEqual(["dbt-helper"])
  })

  test("stops to ask when the server reports collisions, and installs with the chosen mode", async () => {
    const { model, calls } = harness({ prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }) })
    await model.prepare(target)
    expect(model.state.phase).toBe("conflicts")
    expect(calls.install).toEqual([])
    await model.install("overwrite")
    expect(model.state.phase).toBe("done")
    expect(calls.install).toEqual([{ stagingID: "staging_1", mode: "overwrite", directory: "/proj" }])
  })

  test("cancelling at the conflict question discards the staging and installs nothing", async () => {
    const { model, calls } = harness({ prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }) })
    await model.prepare(target)
    await model.cancel()
    expect(model.state.phase).toBe("form")
    expect(calls.discard).toEqual([{ stagingID: "staging_1", directory: "/proj" }])
    expect(calls.install).toEqual([])
    expect(calls.refresh).toEqual([])
  })

  test("a failed prepare returns to the form with the server's code", async () => {
    const { model } = harness({ prepare: async () => ({ ok: false, code: "auth", message: "sign in" }) })
    await model.prepare(target)
    expect(model.state.phase).toBe("form")
    expect(model.state.error).toEqual({ code: "auth", message: "sign in" })
  })

  test("a failed install drops the consumed staging so a retry prepares again", async () => {
    const { model, calls } = harness({
      prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }),
      install: async () => ({ ok: false, code: "expired", message: "expired" }),
    })
    await model.prepare(target)
    await model.install("skip-existing")
    expect(model.state.phase).toBe("form")
    expect(model.state.prepared).toBeUndefined()
    expect(model.state.error?.code).toBe("expired")
    expect(calls.refresh).toEqual([])
  })

  test("a refresh failure never hides a completed install", async () => {
    const { model } = harness({
      refresh: async () => {
        throw new Error("instance gone")
      },
    })
    await model.prepare(target)
    expect(model.state.phase).toBe("done")
  })
})
