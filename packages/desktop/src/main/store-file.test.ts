import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createFileStore } from "./store-file"

async function scratch() {
  return mkdtemp(join(tmpdir(), "store-file-"))
}

test("reads its own writes while the flush is still pending", async () => {
  const dir = await scratch()
  const store = createFileStore(join(dir, "settings"))
  store.set("sandboxes", { sandboxes: [{ id: "sandbox:x" }] })
  expect(store.get("sandboxes")).toEqual({ sandboxes: [{ id: "sandbox:x" }] })
  await store.writer.flush()
  expect(JSON.parse(await Bun.file(store.path).text())).toEqual({ sandboxes: { sandboxes: [{ id: "sandbox:x" }] } })
  await rm(dir, { recursive: true, force: true })
})

test("a set on one key never drops a still-queued write to another", async () => {
  // The failure mode that ruled out keeping electron-store: conf rereads the
  // file per access, so with write-behind flushing, set("b") would load a
  // stale file missing the queued set("a") and clobber it.
  const dir = await scratch()
  const store = createFileStore(join(dir, "settings"))
  store.set("a", 1)
  store.set("b", 2)
  store.set("c", 3)
  await store.writer.flush()
  expect(JSON.parse(await Bun.file(store.path).text())).toEqual({ a: 1, b: 2, c: 3 })
  await rm(dir, { recursive: true, force: true })
})

test("loads an existing electron-store-format file as-is", async () => {
  const dir = await scratch()
  const path = join(dir, "codev.settings")
  // electron-store with fileExtension "" wrote flat keys as tab-indented JSON.
  await writeFile(path, `{\n\t"defaultServerUrl": "sandbox:codev-work",\n\t"sandboxes": {\n\t\t"sandboxes": []\n\t}\n}`)
  const store = createFileStore(path)
  expect(store.get("defaultServerUrl")).toBe("sandbox:codev-work")
  expect(Object.keys(store.store)).toEqual(["defaultServerUrl", "sandboxes"])
  await rm(dir, { recursive: true, force: true })
})

test("writes tab-indented JSON matching the previous on-disk format", async () => {
  const dir = await scratch()
  const store = createFileStore(join(dir, "settings"))
  store.set("k", { nested: true })
  await store.writer.flush()
  expect(await Bun.file(store.path).text()).toBe(`{\n\t"k": {\n\t\t"nested": true\n\t}\n}`)
  await rm(dir, { recursive: true, force: true })
})

test("delete and clear persist, and clear leaves an empty object file", async () => {
  const dir = await scratch()
  const store = createFileStore(join(dir, "settings"))
  store.set("a", 1)
  store.set("b", 2)
  store.delete("a")
  await store.writer.flush()
  expect(JSON.parse(await Bun.file(store.path).text())).toEqual({ b: 2 })
  store.clear()
  await store.writer.flush()
  // store-cleanup's isEmptyStore treats {} as deletable.
  expect(await Bun.file(store.path).text()).toBe("{}")
  expect(store.store).toEqual({})
  await rm(dir, { recursive: true, force: true })
})

test("a corrupt file is reported and starts empty instead of throwing", async () => {
  const dir = await scratch()
  const path = join(dir, "settings")
  await writeFile(path, "{ not json")
  const seen: unknown[] = []
  const store = createFileStore(path, { onError: (error) => seen.push(error) })
  expect(seen).toHaveLength(1)
  expect(store.store).toEqual({})
  store.set("recovered", true)
  await store.writer.flush()
  expect(JSON.parse(await Bun.file(path).text())).toEqual({ recovered: true })
  await rm(dir, { recursive: true, force: true })
})

test("a missing file is the normal first run: empty, no error", async () => {
  const dir = await scratch()
  const seen: unknown[] = []
  const store = createFileStore(join(dir, "settings"), { onError: (error) => seen.push(error) })
  expect(seen).toEqual([])
  expect(store.get("anything")).toBeUndefined()
  await rm(dir, { recursive: true, force: true })
})

test("setting undefined throws like electron-store did", async () => {
  const dir = await scratch()
  const store = createFileStore(join(dir, "settings"))
  expect(() => store.set("k", undefined)).toThrow(TypeError)
  await rm(dir, { recursive: true, force: true })
})
