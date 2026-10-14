import { describe, expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { appBundlePath, parseCodeSignature, stageMacUpdate, stagedBundlePath, swapMacUpdate } from "./mac-update"

describe("parseCodeSignature", () => {
  test("recognizes a Developer ID chain", () => {
    const report = [
      "Executable=/Applications/CoDev.app/Contents/MacOS/CoDev",
      "Identifier=ai.codev.desktop",
      "Format=app bundle with Mach-O universal (x86_64 arm64)",
      "Signature size=9000",
      "Authority=Developer ID Application: Example Corp (ABCDE12345)",
      "Authority=Developer ID Certification Authority",
      "Authority=Apple Root CA",
      "TeamIdentifier=ABCDE12345",
    ].join("\n")
    expect(parseCodeSignature(report)).toBe("signed")
  })

  test("recognizes the linker's ad-hoc signature electron-builder leaves on unsigned builds", () => {
    const report = [
      "Executable=/Applications/CoDev.app/Contents/MacOS/CoDev",
      "Identifier=Electron",
      "CodeDirectory v=20400 size=392 flags=0x20002(adhoc,linker-signed) hashes=9+0 location=embedded",
      "Signature=adhoc",
      "TeamIdentifier=not set",
    ].join("\n")
    expect(parseCodeSignature(report)).toBe("adhoc")
  })

  test("recognizes a bundle with no signature at all", () => {
    expect(parseCodeSignature("/tmp/CoDev.app: code object is not signed at all\n")).toBe("unsigned")
    expect(parseCodeSignature("")).toBe("unsigned")
  })
})

test("appBundlePath walks up from the executable to the bundle", () => {
  expect(appBundlePath("/Applications/CoDev.app/Contents/MacOS/CoDev")).toBe("/Applications/CoDev.app")
})

// Real ditto, mv, and /bin/sh against throwaway bundles; the fake app is a
// directory tree with a marker file, and the "running app" the swap waits on
// is a short sleep.
describe.skipIf(process.platform !== "darwin")("unsigned mac update", () => {
  async function bundle(root: string, name: string, marker: string) {
    const app = join(root, name)
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true })
    await writeFile(join(app, "Contents", "MacOS", "run"), "#!/bin/sh\n", { mode: 0o755 })
    await writeFile(join(app, "Contents", "version"), marker)
    return app
  }

  async function zipped(root: string, app: string) {
    const zip = join(root, "update.zip")
    await new Promise<void>((resolve, reject) => {
      const child = spawn("ditto", ["-c", "-k", "--keepParent", app, zip])
      child.on("error", reject)
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ditto exited ${code}`))))
    })
    return zip
  }

  test("stages the bundle from the archive beside the installed app", async () => {
    const root = await mkdtemp(join(tmpdir(), "codev-mac-update-"))
    try {
      const installed = await bundle(join(root, "Applications"), "CoDev.app", "1")
      const zip = await zipped(root, await bundle(join(root, "build"), "CoDev.app", "2"))

      const staged = await stageMacUpdate({ zip, app: installed })

      expect(staged).toBe(stagedBundlePath(installed))
      expect(await readFile(join(staged, "Contents", "version"), "utf8")).toBe("2")
      expect(await readFile(join(installed, "Contents", "version"), "utf8")).toBe("1")
      expect((await readdir(tmpdir())).some((entry) => entry.startsWith("codev-update-"))).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects an archive without a bundle and leaves the app alone", async () => {
    const root = await mkdtemp(join(tmpdir(), "codev-mac-update-"))
    try {
      const installed = await bundle(join(root, "Applications"), "CoDev.app", "1")
      await mkdir(join(root, "build", "notes"), { recursive: true })
      await writeFile(join(root, "build", "notes", "README"), "nothing here")
      const zip = await zipped(root, join(root, "build", "notes"))

      await expect(stageMacUpdate({ zip, app: installed })).rejects.toThrow("No application bundle")
      expect(existsSync(stagedBundlePath(installed))).toBe(false)
      expect(await readFile(join(installed, "Contents", "version"), "utf8")).toBe("1")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("swaps the staged bundle in once the app exits and removes the archive", async () => {
    const root = await mkdtemp(join(tmpdir(), "codev-mac-update-"))
    try {
      const installed = await bundle(join(root, "Applications"), "CoDev.app", "1")
      const zip = await zipped(root, await bundle(join(root, "build"), "CoDev.app", "2"))
      const staged = await stageMacUpdate({ zip, app: installed })
      const running = spawn("sleep", ["0.5"])
      const log = join(root, "install.log")

      const swap = swapMacUpdate({ app: installed, staged, zip, pid: running.pid!, log, relaunch: false })
      await new Promise<void>((resolve) => swap.on("exit", () => resolve()))

      expect(await readFile(log, "utf8")).toContain(`installed ${installed}`)
      expect(await readFile(join(installed, "Contents", "version"), "utf8")).toBe("2")
      expect(existsSync(staged)).toBe(false)
      expect(existsSync(zip)).toBe(false)
      expect((await readdir(join(root, "Applications"))).filter((entry) => entry.includes(".old."))).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
