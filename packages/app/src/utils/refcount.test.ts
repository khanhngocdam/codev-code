import { describe, expect, test } from "bun:test"
import { createRoot, onCleanup } from "solid-js"
import { createRefCountMap } from "./refcount"
import { pathKey } from "./path-key"

describe("createRefCountMap", () => {
  test("removes an item after its last owner is disposed", () => {
    const removed: string[] = []
    const map = createRefCountMap(
      (key) => key,
      (key) => removed.push(key),
    )
    const first = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("/project")
      return dispose
    })

    first()
    expect(removed).toEqual([])
    second()
    expect(removed).toEqual(["/project"])
  })

  test("keeps equivalent path consumers until the last owner is disposed", () => {
    const removed: string[] = []
    const map = createRefCountMap(
      (key) => key,
      (key) => removed.push(key),
      pathKey,
    )
    const first = createRoot((dispose) => {
      map("C:\\repo")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("C:/repo/")
      return dispose
    })

    first()
    expect(removed).toEqual([])
    second()
    expect(removed).toEqual(["C:/repo"])
  })

  test("an ownerless caller borrows without pinning", () => {
    const removed: string[] = []
    const map = createRefCountMap(
      (key) => key,
      (key) => removed.push(key),
    )

    // No reactive owner: an event handler or async continuation. It must get
    // the item but must not hold a pin nobody can ever release.
    expect(map("/project")).toBe("/project")

    const dispose = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    dispose()
    expect(removed).toEqual(["/project"])
  })

  test("an item's internal cleanups survive its first caller", () => {
    const cleaned: string[] = []
    const map = createRoot(() =>
      createRefCountMap((key) => {
        onCleanup(() => cleaned.push(key))
        return key
      }),
    )

    const first = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("/project")
      return dispose
    })

    // The first caller created the item; its disposal must not tear the shared
    // item down while the second caller still holds it.
    first()
    expect(cleaned).toEqual([])
    second()
    expect(cleaned).toEqual(["/project"])
  })
})
