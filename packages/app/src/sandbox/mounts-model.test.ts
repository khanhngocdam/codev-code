import { expect, test } from "bun:test"
import type { ServerConnection } from "@/context/server"
import { projectRemoval, unmountedGuestPaths, validateSandboxMounts } from "./mounts-model"

test("accepts distinct sibling folders", () => {
  expect(validateSandboxMounts("/home/user/project", ["/home/user/docs", "/srv/data"])).toBeNull()
})

test("rejects duplicates, case-insensitively for Windows paths", () => {
  expect(validateSandboxMounts("/p", ["/a", "/a/"])).toEqual({ code: "duplicate", path: "/a/" })
  expect(validateSandboxMounts("C:\\p", ["C:\\Data", "c:\\data"])).toEqual({ code: "duplicate", path: "c:\\data" })
  // Unix paths stay case-sensitive.
  expect(validateSandboxMounts("/p", ["/a/Data", "/a/data"])).toBeNull()
})

test("rejects nesting in either direction, against the project dir and other mounts", () => {
  expect(validateSandboxMounts("/home/user/project", ["/home/user/project/src"])).toEqual({
    code: "nested",
    path: "/home/user/project/src",
    other: "/home/user/project",
  })
  expect(validateSandboxMounts("/home/user/project", ["/home/user"])).toEqual({
    code: "nested",
    path: "/home/user",
    other: "/home/user/project",
  })
  expect(validateSandboxMounts("/p", ["/data", "/data/sub"])).toEqual({
    code: "nested",
    path: "/data/sub",
    other: "/data",
  })
  // Shared prefixes without a separator boundary are not nesting.
  expect(validateSandboxMounts("/p", ["/data", "/database"])).toBeNull()
})

test("rejects UNC paths", () => {
  expect(validateSandboxMounts("C:\\p", ["\\\\server\\share"])).toEqual({ code: "unc", path: "\\\\server\\share" })
})

const sandbox = (mounts: { path: string; guestPath: string }[]): ServerConnection.Any => ({
  displayName: "test1",
  type: "sidecar",
  variant: "sandbox",
  name: "test1",
  projectDir: "/Users/me/backend",
  mounts,
  http: { url: "http://127.0.0.1:1" },
})

const local: ServerConnection.Any = {
  displayName: "Local",
  type: "sidecar",
  variant: "base",
  http: { url: "http://127.0.0.1:2" },
}

test("a plain server keeps Close", () => {
  expect(projectRemoval({ server: local, worktree: "/Users/me/backend", primary: undefined })).toEqual({
    kind: "close",
  })
})

test("a mounted folder offers Unmount, carrying the host path to remove", () => {
  const server = sandbox([{ path: "/Users/me/hub", guestPath: "/mnt/hub" }])
  expect(projectRemoval({ server, worktree: "/mnt/hub", primary: "/workspace" })).toEqual({
    kind: "unmount",
    path: "/Users/me/hub",
  })
})

// The folder the sandbox was created with is fixed for its life, so the menu
// offers nothing rather than an item that can never do anything.
test("the sandbox's own project folder offers neither", () => {
  const server = sandbox([{ path: "/Users/me/hub", guestPath: "/mnt/hub" }])
  expect(projectRemoval({ server, worktree: "/workspace", primary: "/workspace" })).toBeNull()
})

// Unmounting from the Folders dialog leaves the row behind on purpose —
// sessions may still reference it — so Close has to stay reachable for it.
test("a row whose folder is no longer mounted falls back to Close", () => {
  const server = sandbox([{ path: "/Users/me/hub", guestPath: "/mnt/hub" }])
  expect(projectRemoval({ server, worktree: "/mnt/gone", primary: "/workspace" })).toEqual({ kind: "close" })
})

// The primary is only known once the guest has reported its own directory; a
// row must not silently become unmountable in that gap.
test("with no primary known yet, a mounted folder still resolves by its mount", () => {
  const server = sandbox([{ path: "/Users/me/hub", guestPath: "/mnt/hub" }])
  expect(projectRemoval({ server, worktree: "/mnt/hub", primary: undefined })).toEqual({
    kind: "unmount",
    path: "/Users/me/hub",
  })
  expect(projectRemoval({ server, worktree: "/workspace", primary: undefined })).toEqual({ kind: "close" })
})

test("names the guest paths a save is about to unmount", () => {
  const mounted = [
    { path: "/Users/ana/work/api", guestPath: "/mnt/api" },
    { path: "/Users/ana/work/web", guestPath: "/mnt/web" },
  ]
  expect(unmountedGuestPaths(mounted, ["/Users/ana/work/api"])).toEqual(["/mnt/web"])
  expect(unmountedGuestPaths(mounted, [])).toEqual(["/mnt/api", "/mnt/web"])
  // Adding a folder unmounts nothing.
  expect(unmountedGuestPaths(mounted, [...mounted.map((m) => m.path), "/Users/ana/notes"])).toEqual([])
  // A trailing separator or a different case is the same folder — the host
  // paths here come from a picker on one side and a persisted config on the
  // other, so they are not guaranteed to match literally.
  expect(unmountedGuestPaths(mounted, ["/Users/ana/work/api/", "/Users/ana/work/web"])).toEqual([])
  expect(unmountedGuestPaths([{ path: "C:\\Work\\API", guestPath: "/mnt/c/Work/API" }], ["c:\\work\\api"])).toEqual([])
  // Nothing mounted yet: a sandbox saving its first folder has none to lose.
  expect(unmountedGuestPaths([], ["/Users/ana/work/api"])).toEqual([])
})
