import { describe, expect, test } from "bun:test"
import type { Session } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import { buildHomeSessionRecords, descendantIDs, homeSelectionSeed, sessionAfterRemoval } from "@/pages/home-model"

// The recents list the persistent sidebar and the home screen both render comes
// out of buildHomeSessionRecords, and the subtree a delete evicts comes out of
// descendantIDs. Neither is reachable from a rendered component without a live
// server context, so both are covered here.

const project = (worktree: string, extra?: Partial<LocalProject>): LocalProject => ({
  worktree,
  expanded: true,
  name: undefined,
  sandboxes: [],
  ...extra,
})

const session = (
  id: string,
  directory: string,
  time: { created: number; updated?: number },
  extra?: Partial<Session>,
) =>
  ({
    id,
    projectID: "proj",
    directory,
    title: id,
    time,
    ...extra,
  }) as unknown as Session

function build(input: {
  sessions: Session[]
  projectDirectories: string[]
  projects: LocalProject[]
  byID?: Map<string, LocalProject>
}) {
  return buildHomeSessionRecords({
    sessions: () => input.sessions,
    projectDirectories: () => input.projectDirectories,
    projects: () => input.projects,
    projectByID: () =>
      input.byID ?? new Map(input.projects.flatMap((item) => (item.id ? [[item.id, item] as const] : []))),
  })
}

describe("buildHomeSessionRecords", () => {
  test("keeps only sessions inside the listed directories", () => {
    const inside = session("ses_inside", "/work/app", { created: 1 })
    const outside = session("ses_outside", "/work/other", { created: 2 })

    const records = build({
      sessions: [inside, outside],
      projectDirectories: ["/work/app"],
      projects: [project("/work/app"), project("/work/other")],
    })

    expect(records.map((record) => record.session.id)).toEqual(["ses_inside"])
  })

  test("matches directories through pathKey rather than by string equality", () => {
    // A trailing slash and Windows separators are the same directory. The list
    // is filtered against a Set of keys, so a raw compare would silently drop
    // every session on Windows.
    const records = build({
      sessions: [session("ses_win", "C:\\Work\\App", { created: 1 })],
      projectDirectories: ["C:/Work/App/"],
      projects: [project("C:/Work/App")],
    })

    expect(records.map((record) => record.session.id)).toEqual(["ses_win"])
  })

  test("sorts by last update, falling back to creation time", () => {
    const records = build({
      sessions: [
        session("ses_old", "/work/app", { created: 10, updated: 10 }),
        session("ses_new", "/work/app", { created: 1, updated: 300 }),
        // No `updated` at all: its creation time has to stand in, or it sorts
        // as if it were the oldest session on the list.
        session("ses_created_only", "/work/app", { created: 200 }),
      ],
      projectDirectories: ["/work/app"],
      projects: [project("/work/app")],
    })

    expect(records.map((record) => record.session.id)).toEqual(["ses_new", "ses_created_only", "ses_old"])
  })

  test("collapses duplicate ids, keeping the last copy seen", () => {
    // The index merges a cached page with live events, so the same session can
    // arrive twice — the fresher copy is the one appended later.
    const records = build({
      sessions: [
        session("ses_dupe", "/work/app", { created: 1, updated: 1 }, { title: "stale" }),
        session("ses_dupe", "/work/app", { created: 1, updated: 5 }, { title: "fresh" }),
      ],
      projectDirectories: ["/work/app"],
      projects: [project("/work/app")],
    })

    expect(records).toHaveLength(1)
    expect(records[0]!.session.title).toBe("fresh")
  })

  test("resolves a session living in a project sandbox", () => {
    const withSandbox = project("/work/app", { sandboxes: ["/work/app-sandbox"] })

    const records = build({
      sessions: [session("ses_sandbox", "/work/app-sandbox", { created: 1 })],
      projectDirectories: ["/work/app", "/work/app-sandbox"],
      projects: [withSandbox],
    })

    expect(records).toHaveLength(1)
    expect(records[0]!.project.worktree).toBe("/work/app")
  })

  test("falls back to the project id when no directory matches", () => {
    // The directory filter passes on the sandbox path, but no project claims
    // that path by worktree — projectForSession has to recover it by projectID.
    const owner = project("/work/app", { id: "proj_owner" })

    const records = build({
      sessions: [
        session("ses_by_id", "/work/detached", { created: 1 }, { projectID: "proj_owner" } as Partial<Session>),
      ],
      projectDirectories: ["/work/detached"],
      projects: [owner],
    })

    expect(records).toHaveLength(1)
    expect(records[0]!.project.worktree).toBe("/work/app")
  })

  test("drops a session whose project cannot be resolved at all", () => {
    // Rendering it would mean a row with no project avatar and nowhere to open.
    const records = build({
      sessions: [
        session("ses_orphan", "/work/gone", { created: 1 }, { projectID: "proj_missing" } as Partial<Session>),
      ],
      projectDirectories: ["/work/gone"],
      projects: [],
    })

    expect(records).toEqual([])
  })

  test("names each record by the project display name", () => {
    const records = build({
      sessions: [
        session("ses_named", "/work/app", { created: 2 }),
        session("ses_unnamed", "/work/lib", { created: 1 }),
      ],
      projectDirectories: ["/work/app", "/work/lib"],
      // A project without a name falls back to the last path segment.
      projects: [project("/work/app", { name: "Application" }), project("/work/lib")],
    })

    expect(records.map((record) => record.projectName)).toEqual(["Application", "lib"])
  })
})

describe("descendantIDs", () => {
  const tree = [
    { id: "root" },
    { id: "child_a", parentID: "root" },
    { id: "child_b", parentID: "root" },
    { id: "grandchild", parentID: "child_a" },
    { id: "unrelated" },
    { id: "unrelated_child", parentID: "unrelated" },
  ] as unknown as Session[]

  test("collects the whole subtree, including the root", () => {
    expect([...descendantIDs(tree, "root")].sort()).toEqual(["child_a", "child_b", "grandchild", "root"])
  })

  test("collects only the branch below a child", () => {
    expect([...descendantIDs(tree, "child_a")].sort()).toEqual(["child_a", "grandchild"])
  })

  test("leaves unrelated trees alone", () => {
    const removed = descendantIDs(tree, "root")
    expect(removed.has("unrelated")).toBe(false)
    expect(removed.has("unrelated_child")).toBe(false)
  })

  test("returns just the id for a session with no children", () => {
    expect([...descendantIDs(tree, "grandchild")]).toEqual(["grandchild"])
  })

  test("returns just the id for a session the list does not contain", () => {
    expect([...descendantIDs(tree, "ses_unknown")]).toEqual(["ses_unknown"])
  })

  test("terminates on a parent cycle", () => {
    // Nothing should produce one, but the walk is over server data and an
    // unguarded revisit would hang the delete instead of failing it.
    const cyclic = [
      { id: "a", parentID: "b" },
      { id: "b", parentID: "a" },
    ] as unknown as Session[]

    expect([...descendantIDs(cyclic, "a")].sort()).toEqual(["a", "b"])
  })
})

describe("sessionAfterRemoval", () => {
  // The sidebar's own order: Pinned above Recents, each newest first. The
  // function is handed one flat list because that is what the user reads.
  const listed = ["pinned_a", "recent_a", "recent_b", "recent_c"].map((id) => ({ id })) as unknown as Session[]
  const after = (deleted: string, removed = [deleted]) => sessionAfterRemoval(listed, deleted, new Set(removed))?.id

  test("lands on the row below the deleted one", () => {
    expect(after("recent_a")).toBe("recent_b")
  })

  test("crosses from Pinned into Recents", () => {
    expect(after("pinned_a")).toBe("recent_a")
  })

  test("wraps to the top when the bottom row is deleted", () => {
    expect(after("recent_c")).toBe("pinned_a")
  })

  // The removed set is the whole deleted subtree, not just the one id. Children
  // are not rows today, so this is the defensive half of the skip.
  test("skips rows the same delete took", () => {
    expect(after("recent_a", ["recent_a", "recent_b"])).toBe("recent_c")
  })

  test("wraps past a removed run to the first survivor", () => {
    expect(after("recent_b", ["recent_b", "recent_c", "pinned_a"])).toBe("recent_a")
  })

  // The wrap would otherwise come back around to the deleted session and hand
  // the caller the very row it just removed. Undefined is what sends the user
  // to a new session instead.
  test("is undefined when the delete emptied the list", () => {
    expect(after("recent_a", ["pinned_a", "recent_a", "recent_b", "recent_c"])).toBeUndefined()
  })

  test("is undefined for an empty list", () => {
    expect(sessionAfterRemoval([], "recent_a", new Set(["recent_a"]))).toBeUndefined()
  })

  // Past the rendered cap, so it has no row below it: the top of the list is
  // the only answer that is not arbitrary.
  test("starts at the top for a session the list does not hold", () => {
    expect(after("ses_offscreen")).toBe("pinned_a")
  })

  test("keeps the caller's order rather than re-sorting", () => {
    const reversed = ["recent_c", "recent_b", "recent_a"].map((id) => ({ id })) as unknown as Session[]
    expect(sessionAfterRemoval(reversed, "recent_c", new Set(["recent_c"]))?.id).toBe("recent_b")
  })
})

describe("homeSelectionSeed", () => {
  // A window with no selection opens on the project it was last in; without
  // this the sidebar starts empty, since an unselected project now lists no
  // sessions rather than every project's.
  test("opens on the server's last project", () => {
    expect(homeSelectionSeed({ last: "/w/b", projects: ["/w/a", "/w/b"] })).toBe("/w/b")
  })

  // A folder closed or removed between runs would select a directory that is
  // gone, which shows nothing — the very state the seeding exists to avoid.
  test("ignores a last project the server no longer lists", () => {
    expect(homeSelectionSeed({ last: "/w/gone", projects: ["/w/a"] })).toBeUndefined()
  })

  test("has nothing to open on without a last project", () => {
    expect(homeSelectionSeed({ last: undefined, projects: ["/w/a"] })).toBeUndefined()
  })
})
