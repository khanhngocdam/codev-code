import { describe, expect, test } from "bun:test"
import type { SandboxesState, SandboxItem, SandboxJob } from "@/sandbox/types"
import { workspaceWaiting } from "./waiting"

const sandbox = (runtime: SandboxItem["runtime"]): SandboxItem => ({
  config: { id: "sandbox:work", name: "work", backend: "vz", projectDir: "/tmp/work" },
  runtime,
})

const job = (over: Partial<SandboxJob> = {}): SandboxJob => ({
  kind: "create",
  id: "sandbox:work",
  startedAt: 0,
  status: "running",
  ...over,
})

const state = (over: Partial<SandboxesState> = {}): SandboxesState => ({
  sandboxes: [sandbox({ kind: "starting" })],
  jobs: [],
  ...over,
})

describe("a sandbox on its way", () => {
  test("waits while one boots", () => {
    expect(workspaceWaiting("work", state())).toBe(true)
  })

  // A sandbox being created is not in the list until its job finishes, and one
  // being reset reads "stopped" the whole time its job runs — so the job is the
  // only thing that says either wait is happening.
  test("waits on a job whatever the sandboxes say", () => {
    expect(workspaceWaiting("work", state({ sandboxes: [sandbox({ kind: "stopped" })], jobs: [job()] }))).toBe(true)
    expect(
      workspaceWaiting("work", state({ sandboxes: [sandbox({ kind: "stopped" })], jobs: [job({ kind: "reset" })] })),
    ).toBe(true)
    expect(
      workspaceWaiting("work", state({ sandboxes: [sandbox({ kind: "stopped" })], jobs: [job({ status: "queued" })] })),
    ).toBe(true)
  })

  test("does not wait on Code, or before a sandbox exists", () => {
    expect(workspaceWaiting("code", state())).toBe(false)
    expect(workspaceWaiting("work", state({ sandboxes: [] }))).toBe(false)
    expect(workspaceWaiting("work", undefined)).toBe(false)
  })

  test("does not wait on a sandbox only the user can bring back", () => {
    expect(workspaceWaiting("work", state({ sandboxes: [sandbox({ kind: "stopped" })] }))).toBe(false)
    expect(workspaceWaiting("work", state({ sandboxes: [sandbox({ kind: "failed", message: "no kernel" })] }))).toBe(
      false,
    )
  })

  test("stops waiting once the sandbox is ready", () => {
    expect(
      workspaceWaiting(
        "work",
        state({ sandboxes: [sandbox({ kind: "ready", url: "http://x", username: null, password: null, mounts: [] })] }),
      ),
    ).toBe(false)
  })
})
