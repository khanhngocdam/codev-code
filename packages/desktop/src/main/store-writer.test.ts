import { expect, test } from "bun:test"
import { open, readdir, rename, unlink } from "node:fs/promises"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createAsyncAtomicWriter } from "./store-writer"

test("writes land atomically and rapid writes coalesce to the newest payload", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-writer-"))
  const target = join(dir, "settings")
  const writer = createAsyncAtomicWriter(target)
  writer.write("one")
  writer.write("two")
  writer.write("three")
  expect(await writer.flush()).toBe(true)
  expect(await Bun.file(target).text()).toBe("three")
  // No temp litter after a clean flush.
  expect((await readdir(dir)).filter((name) => name.includes(".tmp"))).toEqual([])
  await rm(dir, { recursive: true, force: true })
})

test("sequential write/flush cycles each persist", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-writer-"))
  const target = join(dir, "settings")
  const writer = createAsyncAtomicWriter(target)
  writer.write("first")
  await writer.flush()
  expect(await Bun.file(target).text()).toBe("first")
  writer.write("second")
  await writer.flush()
  expect(await Bun.file(target).text()).toBe("second")
  await rm(dir, { recursive: true, force: true })
})

test("flush times out instead of hanging when the disk wedges", async () => {
  const writer = createAsyncAtomicWriter("/nowhere/settings", {
    fsImpl: {
      // A wedged journal looks like an fs call that never returns.
      open: () => new Promise(() => undefined),
      rename,
      unlink,
    },
  })
  writer.write("data")
  expect(await writer.flush(50)).toBe(false)
})

test("write errors are reported and leave no temp file behind", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-writer-"))
  const target = join(dir, "settings")
  const seen: unknown[] = []
  const writer = createAsyncAtomicWriter(target, {
    onError: (error) => seen.push(error),
    fsImpl: {
      open,
      rename: async () => {
        throw new Error("rename failed")
      },
      unlink,
    },
  })
  writer.write("data")
  expect(await writer.flush()).toBe(true)
  expect(seen).toHaveLength(1)
  expect(await Bun.file(target).exists()).toBe(false)
  expect((await readdir(dir)).filter((name) => name.includes(".tmp"))).toEqual([])
  await rm(dir, { recursive: true, force: true })
})

test("discard drops an in-flight payload so a deleted store file stays deleted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-writer-"))
  const target = join(dir, "settings")
  let releaseOpen: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    releaseOpen = resolve
  })
  const writer = createAsyncAtomicWriter(target, {
    fsImpl: {
      open: async (path, flags) => {
        await gate
        return open(path, flags)
      },
      rename,
      unlink,
    },
  })
  writer.write("resurrected?")
  // The payload is already in flight (consumed from the queue); discard must
  // still prevent the final rename.
  writer.discard()
  releaseOpen?.()
  expect(await writer.flush()).toBe(true)
  expect(await Bun.file(target).exists()).toBe(false)
  expect((await readdir(dir)).filter((name) => name.includes(".tmp"))).toEqual([])
  await rm(dir, { recursive: true, force: true })
})
