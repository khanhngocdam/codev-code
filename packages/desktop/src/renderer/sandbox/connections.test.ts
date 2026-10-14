import { describe, expect, test } from "bun:test"
import type { SandboxesState } from "@opencode-ai/app/sandbox/types"
import { readySandboxConnections, retainedSandboxServers, startupServer } from "./connections"

const state = (kind: "starting" | "ready" | "failed" | "stopped"): SandboxesState => ({
  job: null,
  sandboxes: [
    {
      config: { id: "sandbox:skills", name: "skills", backend: "vz", projectDir: "/tmp/project" },
      runtime: runtime(kind),
    },
  ],
})

function runtime(kind: "starting" | "ready" | "failed" | "stopped") {
  if (kind === "ready") return { kind, url: "http://127.0.0.1:4096", username: "opencode", password: "secret" }
  if (kind === "failed") return { kind, message: "boom" }
  return { kind }
}

describe("sandbox desktop connections", () => {
  test("publishes a sandbox only after it reports ready", () => {
    expect(readySandboxConnections(state("starting"))).toEqual([])
    expect(readySandboxConnections(state("failed"))).toEqual([])
    expect(readySandboxConnections(state("stopped"))).toEqual([])
    expect(readySandboxConnections(state("ready"))).toEqual([
      expect.objectContaining({ displayName: "skills", label: "Sandbox", variant: "sandbox" }),
    ])
  })

  test("retains a sandbox whatever it is doing, so a restart keeps its tabs", () => {
    const key = "sandbox:skills"
    expect(retainedSandboxServers(state("ready"))).toEqual([key])
    expect(retainedSandboxServers(state("starting"))).toEqual([key])
    expect(retainedSandboxServers(state("failed"))).toEqual([key])
    expect(retainedSandboxServers(state("stopped"))).toEqual([key])
    // A sandbox that is gone is gone: nothing keeps its tabs alive.
    expect(retainedSandboxServers({ job: null, sandboxes: [] })).toEqual([])
    expect(retainedSandboxServers(undefined)).toEqual([])
  })

  test("does not block desktop startup on a configured sandbox default", () => {
    const key = "sandbox:skills"
    expect(startupServer(key, undefined, undefined)).toBe("sidecar")
    expect(startupServer(key, undefined, state("starting"))).toBe("sidecar")
    expect(startupServer(key, undefined, state("ready"))).toBe(key)
  })

  test("delegates non-sandbox keys to the WSL rules", () => {
    expect(startupServer(null, undefined, undefined)).toBe("sidecar")
    expect(startupServer("wsl:Debian", undefined, state("ready"))).toBe("sidecar")
    expect(startupServer("http://example.test", undefined, undefined)).toBe("http://example.test")
  })
})
