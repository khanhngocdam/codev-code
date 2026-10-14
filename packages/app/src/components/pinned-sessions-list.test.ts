import { describe, expect, test } from "bun:test"
import { orderPinnedRecords, togglePinnedIDs } from "./pinned-sessions-list"

const record = (id: string) => ({ session: { id } })
const ids = (records: { session: { id: string } }[]) => records.map((item) => item.session.id)

describe("orderPinnedRecords", () => {
  test("follows pin order, not the order records arrive in", () => {
    // records() is sorted by recency; the pinned list must not be, or a pinned
    // row would jump position every time its session was touched.
    const records = [record("a"), record("b"), record("c")]
    expect(ids(orderPinnedRecords(records, ["c", "a"]))).toEqual(["c", "a"])
  })

  test("drops ids with no matching record", () => {
    // Pins outlive their sessions: deleted elsewhere, archived, or belonging to
    // a project that is no longer open. Resolving through records is what keeps
    // the stored list self-healing.
    expect(ids(orderPinnedRecords([record("a")], ["gone", "a", "also-gone"]))).toEqual(["a"])
  })

  test("is empty when nothing is pinned", () => {
    expect(orderPinnedRecords([record("a")], [])).toEqual([])
  })

  test("is empty when no pin resolves", () => {
    expect(orderPinnedRecords([record("a")], ["b"])).toEqual([])
  })
})

describe("togglePinnedIDs", () => {
  test("adds to the front so the newest pin leads", () => {
    expect(togglePinnedIDs(["a"], "b")).toEqual(["b", "a"])
  })

  test("removes on a second toggle", () => {
    expect(togglePinnedIDs(["b", "a"], "b")).toEqual(["a"])
    expect(togglePinnedIDs(["b", "a"], "a")).toEqual(["b"])
  })

  test("never duplicates an id", () => {
    expect(togglePinnedIDs(togglePinnedIDs(["a"], "b"), "b")).toEqual(["a"])
  })

  test("does not mutate the list it was given", () => {
    const before = ["a"]
    togglePinnedIDs(before, "b")
    expect(before).toEqual(["a"])
  })
})
