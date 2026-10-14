import { describe, expect, test } from "bun:test"
import { isDefaultTitle, selectContinueSession, selectEmptySession } from "../../src/util/session"

describe("util.session", () => {
  test("recognizes generated parent and child titles", () => {
    expect(isDefaultTitle("New session - 2026-06-06T12:34:56.789Z")).toBeTrue()
    expect(isDefaultTitle("Child session - 2026-06-06T12:34:56.789Z")).toBeTrue()
    expect(isDefaultTitle("New session - custom")).toBeFalse()
  })
})

function session(overrides: {
  id: string
  title?: string
  directory?: string
  parentID?: string
  archived?: number
  updated?: number
}) {
  return {
    id: overrides.id,
    title: overrides.title ?? "New session - 2026-06-06T12:34:56.789Z",
    directory: overrides.directory,
    parentID: overrides.parentID,
    time: { updated: overrides.updated ?? 0, archived: overrides.archived },
  }
}

describe("selectEmptySession", () => {
  test("returns the newest reusable empty session in the directory", () => {
    const match = selectEmptySession(
      [session({ id: "old", directory: "/work", updated: 1 }), session({ id: "new", directory: "/work", updated: 5 })],
      "/work",
    )
    expect(match?.id).toBe("new")
  })

  test("ignores archived, parented, titled, and other-directory sessions", () => {
    const match = selectEmptySession(
      [
        session({ id: "archived", directory: "/work", archived: 123, updated: 9 }),
        session({ id: "child", directory: "/work", parentID: "root", updated: 9 }),
        session({ id: "titled", directory: "/work", title: "Fix the bug", updated: 9 }),
        session({ id: "elsewhere", directory: "/other", updated: 9 }),
        session({ id: "reusable", directory: "/work", updated: 2 }),
      ],
      "/work",
    )
    expect(match?.id).toBe("reusable")
  })

  test("matches any directory when none is provided", () => {
    const match = selectEmptySession([session({ id: "any", directory: "/somewhere", updated: 3 })])
    expect(match?.id).toBe("any")
  })

  test("returns undefined when nothing is reusable", () => {
    expect(selectEmptySession([session({ id: "titled", title: "Real work" })], "/work")).toBeUndefined()
  })
})

describe("selectContinueSession", () => {
  test("prefers the newest non-default-titled conversation", () => {
    const match = selectContinueSession([
      session({ id: "empty", updated: 10 }),
      session({ id: "real", title: "Ship the feature", updated: 4 }),
    ])
    expect(match?.id).toBe("real")
  })

  test("falls back to the newest session when all are default-titled", () => {
    const match = selectContinueSession([session({ id: "older", updated: 1 }), session({ id: "newer", updated: 8 })])
    expect(match?.id).toBe("newer")
  })

  test("skips child sessions", () => {
    const match = selectContinueSession([
      session({ id: "child", title: "Ship the feature", parentID: "root", updated: 10 }),
      session({ id: "root", title: "Earlier work", updated: 3 }),
    ])
    expect(match?.id).toBe("root")
  })

  test("returns undefined for an empty list", () => {
    expect(selectContinueSession([])).toBeUndefined()
  })
})
