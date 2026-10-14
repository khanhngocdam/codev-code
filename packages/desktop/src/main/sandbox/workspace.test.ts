import { expect, test } from "bun:test"
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSandboxWorkspaces, DEFAULT_SANDBOX_NAME } from "./workspace"

const appName = "CoDev"

test("macOS and Linux keep the placeholder folders under the app's data directory", () => {
  expect(
    createSandboxWorkspaces({
      platform: "darwin",
      localAppData: undefined,
      appName,
      userData: "/Users/ana/Library/Application Support/CoDev",
    }).defaultDir(),
  ).toBe(`/Users/ana/Library/Application Support/CoDev/sandbox-workspaces/${DEFAULT_SANDBOX_NAME}`)
  expect(
    createSandboxWorkspaces({
      platform: "linux",
      localAppData: undefined,
      appName,
      userData: "/home/ana/.config/CoDev",
    }).defaultDir(),
  ).toBe(`/home/ana/.config/CoDev/sandbox-workspaces/${DEFAULT_SANDBOX_NAME}`)
})

// userData resolves under %APPDATA%, which folder redirection can put on a UNC
// share — and the WSL backend reaches a sandbox's project folder through
// `wslpath`, which cannot translate one, so the sandbox would never start.
test("Windows uses LOCALAPPDATA even when userData has been redirected to a UNC share", () => {
  expect(
    createSandboxWorkspaces({
      platform: "win32",
      localAppData: "C:\\Users\\ana\\AppData\\Local",
      appName,
      userData: "\\\\files\\profiles\\ana\\AppData\\Roaming\\CoDev",
    }).defaultDir(),
  ).toBe(`C:\\Users\\ana\\AppData\\Local\\CoDev\\sandbox-workspaces\\${DEFAULT_SANDBOX_NAME}`)
})

// Cannot happen on a real install, but losing the environment variable must not
// be what stops someone creating a sandbox.
test("an unset LOCALAPPDATA falls back to the app data directory", () => {
  expect(
    createSandboxWorkspaces({
      platform: "win32",
      localAppData: undefined,
      appName,
      userData: "C:\\Users\\ana\\AppData\\Roaming\\CoDev",
    }).defaultDir(),
  ).toBe(`C:\\Users\\ana\\AppData\\Roaming\\CoDev\\sandbox-workspaces\\${DEFAULT_SANDBOX_NAME}`)
})

test("ensureDefault creates the folder and remove takes it away again", async () => {
  const userData = await mkdtemp(join(tmpdir(), "codev-workspaces-"))
  const workspaces = createSandboxWorkspaces({ platform: process.platform, localAppData: undefined, appName, userData })

  const dir = await workspaces.ensureDefault()
  expect(dir).toBe(workspaces.defaultDir())
  expect((await stat(dir)).isDirectory()).toBe(true)
  // Creating twice is what a reset or a re-add does; it must not throw.
  expect(await workspaces.ensureDefault()).toBe(dir)

  await workspaces.remove(dir)
  expect(await stat(dir).catch(() => null)).toBe(null)
  await rm(userData, { recursive: true, force: true })
})

test("remove refuses any path the app did not make up", async () => {
  const userData = await mkdtemp(join(tmpdir(), "codev-workspaces-"))
  const elsewhere = await mkdtemp(join(tmpdir(), "codev-real-project-"))
  await writeFile(join(elsewhere, "notes.md"), "the user's work")
  const workspaces = createSandboxWorkspaces({ platform: process.platform, localAppData: undefined, appName, userData })

  // A sandbox pointed at a folder the user chose reaches remove only through a
  // corrupted config, and deleting that folder would destroy their work.
  await workspaces.remove(elsewhere)
  expect((await stat(join(elsewhere, "notes.md"))).isFile()).toBe(true)
  // The root itself is not one of the folders it hands out either.
  await workspaces.remove(workspaces.root)
  expect(await stat(userData).catch(() => null)).not.toBe(null)

  await rm(userData, { recursive: true, force: true })
  await rm(elsewhere, { recursive: true, force: true })
})
