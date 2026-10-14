import { expect, test } from "bun:test"
import type { ServerConnection } from "@/context/server"
import { isPlaceholderSandbox, sandboxProjectHostName } from "./projects"

const sandbox = (
  input?: Partial<{ projectDir: string; mounts: { path: string; guestPath: string }[]; placeholderProject: boolean }>,
) =>
  ({
    type: "sidecar",
    variant: "sandbox",
    name: "codev-work",
    projectDir: "/home/user/repos/openwork",
    http: { url: "http://127.0.0.1:4096" },
    ...input,
  }) satisfies ServerConnection.Any

test("names the primary folder after the host project dir", () => {
  const conn = sandbox()
  expect(sandboxProjectHostName(conn, "/workspace", "/workspace")).toBe("openwork")
  // WSL reports the translated host path as the primary directory.
  expect(sandboxProjectHostName(conn, "/mnt/c/repos/openwork", "/mnt/c/repos/openwork")).toBe("openwork")
})

test("covers /workspace before sync has reported the primary directory", () => {
  expect(sandboxProjectHostName(sandbox(), "/workspace", undefined)).toBe("openwork")
  expect(sandboxProjectHostName(sandbox(), "/workspace", "")).toBe("openwork")
})

test("names extra mounts after their host folder", () => {
  const conn = sandbox({
    mounts: [{ path: "/home/user/works/vibe-coding", guestPath: "/mnt/vibe-coding" }],
  })
  expect(sandboxProjectHostName(conn, "/mnt/vibe-coding", "/workspace")).toBe("vibe-coding")
})

test("returns nothing for unknown guest paths and non-sandbox servers", () => {
  expect(sandboxProjectHostName(sandbox(), "/mnt/unknown", "/workspace")).toBeUndefined()
  const http: ServerConnection.Any = { type: "http", http: { url: "http://example.com" } }
  expect(sandboxProjectHostName(http, "/workspace", "/workspace")).toBeUndefined()
})

test("recognises the sandbox whose project folder the app made up", () => {
  expect(isPlaceholderSandbox(sandbox())).toBe(false)
  expect(isPlaceholderSandbox(sandbox({ placeholderProject: true }))).toBe(true)
  // Every other kind of server has a folder the user chose, by definition.
  const http: ServerConnection.Any = { type: "http", http: { url: "http://example.com" } }
  expect(isPlaceholderSandbox(http)).toBe(false)
})
