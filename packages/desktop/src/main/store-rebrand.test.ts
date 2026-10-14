import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rebrandStoreName, renameLegacyStoreFiles } from "./store-rebrand"

const roots: string[] = []

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "codev-store-rebrand-"))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("store rebrand", () => {
  test("renames pre-rebrand store files and leaves everything else alone", async () => {
    const root = await tempRoot()
    await writeFile(join(root, "opencode.settings"), '{"defaultServerUrl":"http://localhost:4096"}')
    await writeFile(join(root, "opencode.global.dat"), '{"server":{}}')
    await writeFile(join(root, "opencode.workspace.home-foo.abc.dat"), '{"workspace:layout":"wide"}')
    await writeFile(join(root, "default.dat"), "{}")
    await writeFile(join(root, "window-state-main.json"), "{}")
    await mkdir(join(root, "opencode"))

    const renamed = renameLegacyStoreFiles(root)

    expect(renamed.sort()).toEqual(["codev.global.dat", "codev.settings", "codev.workspace.home-foo.abc.dat"])
    expect((await readdir(root)).sort()).toEqual([
      "codev.global.dat",
      "codev.settings",
      "codev.workspace.home-foo.abc.dat",
      "default.dat",
      "opencode",
      "window-state-main.json",
    ])
    expect(await readFile(join(root, "codev.settings"), "utf8")).toBe('{"defaultServerUrl":"http://localhost:4096"}')
  })

  test("keeps the rebranded file when both names exist", async () => {
    const root = await tempRoot()
    await writeFile(join(root, "opencode.global.dat"), '{"server":"old"}')
    await writeFile(join(root, "codev.global.dat"), '{"server":"new"}')

    expect(renameLegacyStoreFiles(root)).toEqual([])
    expect(await readFile(join(root, "codev.global.dat"), "utf8")).toBe('{"server":"new"}')
  })

  test("does nothing on a first run", async () => {
    expect(renameLegacyStoreFiles(join(await tempRoot(), "missing"))).toEqual([])
  })

  test("rebrands only the legacy prefix", () => {
    expect(rebrandStoreName("opencode.workspace.a.b.dat")).toBe("codev.workspace.a.b.dat")
    expect(rebrandStoreName("default.dat")).toBe("default.dat")
  })
})
