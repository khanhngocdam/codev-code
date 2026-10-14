import { expect, test } from "bun:test"

// node:sqlite exists in the Electron main process (Node), but not in the Bun
// test runtime on this Bun version — load lazily and skip when unavailable.
const draftStore = await import("./draft-store").then(
  (mod) => mod,
  () => undefined,
)

test.skipIf(!draftStore)("flushes the latest buffered draft and stores blobs", () => {
  const store = draftStore!.createDesktopDraftStore(":memory:")
  store.set("prompt", "first")
  store.set("prompt", "latest")
  expect(store.get("prompt")).toBe("latest")
  store.flush()
  expect(store.get("prompt")).toBe("latest")

  const bytes = new TextEncoder().encode("image")
  const id = store.putBlob(bytes)
  // Buffered blobs must be readable before the 500ms flush lands.
  expect(store.getBlob(id)).toEqual(Buffer.from(bytes))
  store.flush()
  expect(store.getBlob(id)).toEqual(Buffer.from(bytes))
  store.close()
})
