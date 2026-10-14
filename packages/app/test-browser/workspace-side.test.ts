import { expect, test } from "bun:test"
import { ServerConnection } from "@/context/server"
import { tabKey, type Tab } from "@/context/tabs"
import type { SandboxesState } from "@/sandbox/types"
import {
  effectiveSide,
  folderEntry,
  folderForDirectory,
  leavesWorkEmpty,
  nextTabScope,
  reorderWithinScope,
  reorderWithinSide,
  selectionForSide,
  serversForSide,
  sessionProjectSelection,
  sideForServer,
  tabsForScope,
  tabsForSide,
  workSideAvailable,
  workspaceEmptyState,
  type TabScope,
} from "@/workspace/side"

const local: ServerConnection.Any = {
  displayName: "Local Server",
  type: "sidecar",
  variant: "base",
  http: { url: "http://127.0.0.1:1" },
}

const wsl: ServerConnection.Any = {
  displayName: "Ubuntu",
  type: "sidecar",
  variant: "wsl",
  distro: "Ubuntu-24.04",
  http: { url: "http://127.0.0.1:2" },
}

const remote: ServerConnection.Any = {
  displayName: "Remote",
  type: "http",
  http: { url: "https://example.test" },
}

const sandbox = (name: string): ServerConnection.Any => ({
  displayName: name,
  type: "sidecar",
  variant: "sandbox",
  name,
  http: { url: `http://127.0.0.1:9${name.length}` },
})

const sessionTab = (server: string, sessionId: string, directory?: string): Tab =>
  ({ type: "session", server, sessionId, directory }) as unknown as Tab

const draftTab = (server: string, draftID: string, directory: string): Tab =>
  ({ type: "draft", server, draftID, directory }) as unknown as Tab

const FOLDERS = ["/workspace", "/mnt/shared", "/mnt/shared-2"]

const folderScope = (server: string, directory: string, folders = FOLDERS): TabScope =>
  ({ type: "folder", server, directory, folders }) as TabScope

test("only sandboxes belong to Work", () => {
  expect(sideForServer(local)).toBe("code")
  expect(sideForServer(wsl)).toBe("code")
  expect(sideForServer(remote)).toBe("code")
  expect(sideForServer(sandbox("work"))).toBe("work")
})

test("Code keeps every non-sandbox server, Work keeps the sandboxes", () => {
  const all = [local, wsl, remote, sandbox("a"), sandbox("b")]
  expect(serversForSide(all, "code")).toEqual([local, wsl, remote])
  expect(serversForSide(all, "work").map((conn) => ServerConnection.key(conn))).toEqual(["sandbox:a", "sandbox:b"])
})

test("splits session tabs by the side their server belongs to", () => {
  const tabs = [sessionTab("sidecar", "s1"), sessionTab("sandbox:a", "s2"), sessionTab("wsl:Ubuntu", "s3")]
  expect(tabsForSide(tabs, "code").map((tab) => tab.server)).toEqual(["sidecar", "wsl:Ubuntu"])
  expect(tabsForSide(tabs, "work").map((tab) => tab.server)).toEqual(["sandbox:a"])
})

test("keeps the current selection when switching back to a side it belongs to", () => {
  const all = [local, wsl, sandbox("a")]
  expect(selectionForSide(all, "code", ServerConnection.key(wsl))).toBe(wsl)
})

test("falls back to the first server of a side the selection does not belong to", () => {
  const all = [local, wsl, sandbox("a")]
  expect(selectionForSide(all, "work", ServerConnection.key(wsl))?.displayName).toBe("a")
  expect(selectionForSide(all, "code", "sandbox:a")).toBe(local)
})

test("a side with no servers has nothing to select", () => {
  expect(selectionForSide([local], "work", undefined)).toBeUndefined()
})

// The strip only ever hands back the keys it is showing, and tabs.reorder()
// rejects anything that is not the complete set, so a filtered drag would
// otherwise be a silent no-op.
test("reorders one side in place and leaves the other side untouched", () => {
  const tabs = [
    sessionTab("sidecar", "c1"),
    sessionTab("sandbox:a", "w1"),
    sessionTab("sidecar", "c2"),
    sessionTab("sandbox:a", "w2"),
  ]
  const reordered = reorderWithinSide(tabs, "code", [tabKey(tabs[2]), tabKey(tabs[0])])
  expect(reordered).toEqual([tabKey(tabs[2]), tabKey(tabs[1]), tabKey(tabs[0]), tabKey(tabs[3])])
})

test("ignores a reorder that does not cover the whole side", () => {
  const tabs = [sessionTab("sidecar", "c1"), sessionTab("sidecar", "c2"), sessionTab("sandbox:a", "w1")]
  expect(reorderWithinSide(tabs, "code", [tabKey(tabs[0])])).toEqual(tabs.map(tabKey))
})

// A "work" side persisted where Work is not available must not strand the
// sidebar on a side whose tab strip is hidden — there would be no way back.
test("collapses to Code where Work is unavailable", () => {
  expect(effectiveSide("work", true)).toBe("work")
  expect(effectiveSide("work", false)).toBe("code")
  expect(effectiveSide("code", false)).toBe("code")
})

// Sandboxes are opt-in: a profile that has never made one gets no Work side and
// no Code/Work strip until it does, or turns the preference on.
test("hides Work for a sandbox-less profile that has not opted in", () => {
  expect(workSideAvailable({ sandboxesSupported: true, preference: false, sandboxes: [] })).toBe(false)
  expect(workSideAvailable({ sandboxesSupported: true, preference: true, sandboxes: [] })).toBe(true)
})

// Owning a sandbox shows Work whatever the preference says: hiding the side its
// servers live on would strand them.
test("shows Work once a sandbox exists, preference or not", () => {
  expect(
    workSideAvailable({ sandboxesSupported: true, preference: false, sandboxes: [{ config: { id: "sandbox:a" } }] }),
  ).toBe(true)
  expect(
    workSideAvailable({ sandboxesSupported: true, preference: true, sandboxes: [{ config: { id: "sandbox:a" } }] }),
  ).toBe(true)
})

// The web build has no sandbox platform at all, so neither the preference nor a
// stale list can conjure a Work side.
test("never shows Work where sandboxes are unsupported", () => {
  expect(
    workSideAvailable({ sandboxesSupported: false, preference: true, sandboxes: [{ config: { id: "sandbox:a" } }] }),
  ).toBe(false)
  expect(workSideAvailable({ sandboxesSupported: false, preference: false, sandboxes: undefined })).toBe(false)
})

// An undefined list is "not loaded yet", not "none": collapsing on it bounced
// the sidebar to Code on every launch and in the beat after the first sandbox
// was created.
test("keeps Work while the sandbox list has not arrived", () => {
  expect(workSideAvailable({ sandboxesSupported: true, preference: false, sandboxes: undefined })).toBe(true)
})

// Answered from the list as it stands before the removal: the sandbox list
// updates over IPC a beat later, so reading it afterwards is a race.
test("knows when removing a server empties the Work side", () => {
  const configured = [{ config: { id: "sandbox:a" } }, { config: { id: "sandbox:b" } }]
  expect(leavesWorkEmpty(configured, "sandbox:a")).toBe(false)
  expect(leavesWorkEmpty([{ config: { id: "sandbox:a" } }], "sandbox:a")).toBe(true)
})

test("removing a non-sandbox server never empties Work", () => {
  expect(leavesWorkEmpty([], "wsl:Ubuntu-24.04")).toBe(false)
  expect(leavesWorkEmpty([], "sidecar")).toBe(false)
})

// A folder owns a directory that is itself or that sits under it. The prefix
// test has to stop at a path boundary, because mount guest names dedup with a
// -2 suffix and /mnt/shared must not swallow /mnt/shared-2.
test("resolves a directory to the folder that owns it", () => {
  expect(folderForDirectory("/workspace", FOLDERS)).toBe("/workspace")
  expect(folderForDirectory("/workspace/packages/app", FOLDERS)).toBe("/workspace")
  expect(folderForDirectory("/mnt/shared-2", FOLDERS)).toBe("/mnt/shared-2")
  expect(folderForDirectory("/mnt/shared-2/src", FOLDERS)).toBe("/mnt/shared-2")
  expect(folderForDirectory("/mnt/other", FOLDERS)).toBeUndefined()
  expect(folderForDirectory(undefined, FOLDERS)).toBeUndefined()
})

test("the deepest folder wins when folders nest", () => {
  const nested = ["/workspace", "/workspace/packages"]
  expect(folderForDirectory("/workspace/packages/app", nested)).toBe("/workspace/packages")
  expect(folderForDirectory("/workspace/script", nested)).toBe("/workspace")
})

test("normalizes separators and trailing slashes", () => {
  expect(folderForDirectory("/workspace/", FOLDERS)).toBe("/workspace")
  expect(folderForDirectory("C:\\repos\\api\\src", ["C:/repos/api"])).toBe("C:/repos/api")
})

// The regression lock for the Code side: a side scope must resolve to exactly
// what the side filter alone did before folders existed.
test("a side scope is the plain side filter", () => {
  const tabs = [sessionTab("sidecar", "c1"), sessionTab("sandbox:a", "w1", "/workspace")]
  expect(tabsForScope(tabs, { type: "side", side: "code" })).toEqual(tabsForSide(tabs, "code"))
  expect(tabsForScope(tabs, { type: "side", side: "work" })).toEqual(tabsForSide(tabs, "work"))
})

test("a folder scope keeps only that sandbox's tabs in that folder", () => {
  const tabs = [
    sessionTab("sidecar", "c1", "/home/dev/api"),
    sessionTab("sandbox:a", "a-primary", "/workspace"),
    sessionTab("sandbox:a", "a-shared", "/mnt/shared"),
    sessionTab("sandbox:b", "b-primary", "/workspace"),
  ]
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/workspace")).map((tab) => tab.sessionId)).toEqual(["a-primary"])
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/mnt/shared")).map((tab) => tab.sessionId)).toEqual(["a-shared"])
})

// Both sandboxes mount their project folder at the same guest path, which is
// why the server has to be part of the key.
test("the same guest path in two sandboxes gives two lists", () => {
  const tabs = [sessionTab("sandbox:a", "a1", "/workspace"), sessionTab("sandbox:b", "b1", "/workspace")]
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/workspace")).map((tab) => tab.sessionId)).toEqual(["a1"])
  expect(tabsForScope(tabs, folderScope("sandbox:b", "/workspace")).map((tab) => tab.sessionId)).toEqual(["b1"])
})

// The project folder is not privileged: it is one folder among the mounts.
test("the primary folder is scoped like any other", () => {
  const tabs = [sessionTab("sandbox:a", "primary", "/workspace"), sessionTab("sandbox:a", "extra", "/mnt/shared")]
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/mnt/shared")).map((tab) => tab.sessionId)).toEqual(["extra"])
})

// A tab that has not learned its directory, or points at a folder the sandbox
// no longer lists, must never be invisible in every folder — it is exactly the
// tab that has never rendered and so never had a chance to learn where it goes.
test("an unresolved tab shows in every folder of its own sandbox and no other", () => {
  const tabs = [sessionTab("sandbox:a", "unknown"), sessionTab("sandbox:a", "stale", "/mnt/gone")]
  for (const directory of FOLDERS) {
    expect(tabsForScope(tabs, folderScope("sandbox:a", directory)).map((tab) => tab.sessionId)).toEqual([
      "unknown",
      "stale",
    ])
  }
  expect(tabsForScope(tabs, folderScope("sandbox:b", "/workspace"))).toEqual([])
})

test("draft tabs scope by their own directory", () => {
  const tabs = [draftTab("sandbox:a", "d1", "/mnt/shared/src"), draftTab("sandbox:a", "d2", "/workspace")]
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/mnt/shared"))).toEqual([tabs[0]])
})

// The strip compares tabs by reference (the active highlight, the close index,
// the For key), so the filter must hand back the store's own objects.
test("keeps tab identity", () => {
  const tabs = [sessionTab("sandbox:a", "a1", "/workspace")]
  expect(tabsForScope(tabs, folderScope("sandbox:a", "/workspace"))[0]).toBe(tabs[0])
})

test("reorders one folder in place and leaves the rest untouched", () => {
  const tabs = [
    sessionTab("sidecar", "c1"),
    sessionTab("sandbox:a", "w1", "/workspace"),
    sessionTab("sandbox:a", "s1", "/mnt/shared"),
    sessionTab("sandbox:a", "w2", "/workspace"),
  ]
  const scope = folderScope("sandbox:a", "/workspace")
  const reordered = reorderWithinScope(tabs, scope, [tabKey(tabs[3]), tabKey(tabs[1])])
  expect(reordered).toEqual([tabKey(tabs[0]), tabKey(tabs[3]), tabKey(tabs[2]), tabKey(tabs[1])])
})

test("ignores a reorder that does not cover the whole folder", () => {
  const tabs = [sessionTab("sandbox:a", "w1", "/workspace"), sessionTab("sandbox:a", "w2", "/workspace")]
  const scope = folderScope("sandbox:a", "/workspace")
  expect(reorderWithinScope(tabs, scope, [tabKey(tabs[0])])).toEqual(tabs.map(tabKey))
})

// An unresolved tab is in the visible list, so it must be in the key list the
// strip hands back — otherwise reorder() sees a short list and silently drops
// the drag.
test("a folder holding an unresolved tab still reorders", () => {
  const tabs = [sessionTab("sandbox:a", "w1", "/workspace"), sessionTab("sandbox:a", "unknown")]
  const scope = folderScope("sandbox:a", "/workspace")
  expect(reorderWithinScope(tabs, scope, [tabKey(tabs[1]), tabKey(tabs[0])])).toEqual([
    tabKey(tabs[1]),
    tabKey(tabs[0]),
  ])
})

const selectedServer = (server: string, directory?: string, folders = FOLDERS) =>
  ({ server, directory, folders }) as Parameters<typeof nextTabScope>[0]["selected"]

// The regression: every sandbox that exists is retained, and the selection
// resolver is empty right after a side switch — so the restart hold below also
// fired on a plain switch to Code, pinning the Work folder scope there. The
// strip went on showing the sandbox's tabs, every Code tab was filtered out,
// and + opened drafts in the sandbox.
test("switching to Code never keeps a Work folder scope", () => {
  const previous = folderScope("sandbox:a", "/workspace")
  expect(nextTabScope({ side: "code", previous, retained: ["sandbox:a"] })).toEqual({ type: "side", side: "code" })
})

// The same gate from the other direction: a hold is only ever for a scope
// whose server belongs to the side on screen.
test("switching to Work never keeps a Code folder scope", () => {
  const previous = folderScope("sidecar", "/home/dev/api")
  expect(nextTabScope({ side: "work", previous, retained: ["sidecar"] })).toEqual({ type: "side", side: "work" })
})

// The case the hold is for: a sandbox restarting to apply a mounted folder
// leaves the connection list for a second or two while the user stays on Work.
test("on Work a restarting sandbox keeps the folder scope it had", () => {
  const previous = folderScope("sandbox:a", "/workspace")
  expect(nextTabScope({ side: "work", previous, retained: ["sandbox:a"] })).toBe(previous)
})

test("a removed sandbox does not hold its folder scope", () => {
  const previous = folderScope("sandbox:a", "/workspace")
  expect(nextTabScope({ side: "work", previous, retained: [] })).toEqual({ type: "side", side: "work" })
})

test("a selected sandbox scopes the strip to its folder", () => {
  const previous = folderScope("sandbox:a", "/workspace")
  expect(
    nextTabScope({
      side: "work",
      previous,
      retained: ["sandbox:a", "sandbox:b"],
      selected: selectedServer("sandbox:b", "/mnt/shared"),
    }),
  ).toEqual(folderScope("sandbox:b", "/mnt/shared"))
})

// Code scopes the same way Work does: one project of the selected server.
test("a selected Code server scopes the strip to one of its projects", () => {
  const folders = ["/home/dev/api", "/home/dev/web"]
  expect(
    nextTabScope({
      side: "code",
      previous: undefined,
      retained: [],
      selected: selectedServer("sidecar", "/home/dev/api", folders),
    }),
  ).toEqual(folderScope("sidecar", "/home/dev/api", folders))
})

test("a server with no resolvable folder falls back to the whole side", () => {
  expect(
    nextTabScope({
      side: "work",
      previous: undefined,
      retained: ["sandbox:a"],
      selected: selectedServer("sandbox:a", undefined, []),
    }),
  ).toEqual({ type: "side", side: "work" })
})

// The web build resolves no selection at all, so its strip stays upstream's
// single list whatever server is retained or was shown before.
test("with nothing selected and nothing retained the side is the scope", () => {
  expect(nextTabScope({ side: "code", previous: undefined, retained: [] })).toEqual({ type: "side", side: "code" })
})

// Every session the chain can reach still exists unless a test says otherwise,
// and the folder has no other session to fall back to — the arrangement every
// case below varies one piece of.
const entry = (input: Partial<Parameters<typeof folderEntry>[0]> & { gone?: string[]; recent?: string }) =>
  folderEntry({
    serverExists: true,
    ...input,
    exists: (sessionId) => Promise.resolve(!(input.gone ?? []).includes(sessionId)),
    recentSession: () => Promise.resolve(input.recent),
  })

test("selecting a folder returns to the session it was left on", async () => {
  const draft = draftTab("sandbox:a", "d1", "/workspace")
  expect(await entry({ lastSession: "ses_1", openDraft: draft })).toEqual({
    type: "session",
    sessionId: "ses_1",
  })
})

// A removed sandbox leaves its recorded session behind; navigating to it would
// be a dead route.
test("a recorded session on a vanished server falls through", async () => {
  const draft = draftTab("sandbox:a", "d1", "/workspace")
  expect(await entry({ lastSession: "ses_1", serverExists: false, openDraft: draft })).toEqual({
    type: "draft",
    tab: draft,
  })
  expect(await entry({ lastSession: "ses_1", serverExists: false })).toEqual({ type: "new" })
})

// The reported bug: a sandbox reset re-clones its disk, so every session the
// app recorded for a folder is gone while the record itself survives. Landing
// on it left the user on "This session cannot be found" every single time they
// selected that folder, with closing the tab the only way out.
test("a recorded session the server no longer has falls through", async () => {
  expect(await entry({ lastSession: "ses_gone", gone: ["ses_gone"], recent: "ses_live" })).toEqual({
    type: "session",
    sessionId: "ses_live",
  })
  expect(await entry({ lastSession: "ses_gone", gone: ["ses_gone"] })).toEqual({ type: "new" })
})

test("with no history a folder lands on its open draft, then on a new one", async () => {
  const draft = draftTab("sandbox:a", "d1", "/workspace")
  expect(await entry({ openDraft: draft })).toEqual({ type: "draft", tab: draft })
  expect(await entry({})).toEqual({ type: "new" })
})

// Every folder is in this state the first time it is opened after per-folder
// strips shipped: it has tabs, but nothing has recorded where it was left.
// Minting an empty draft beside tabs that are already there is the wrong move.
test("a folder with tabs but no recorded history lands on one of them", async () => {
  const open = sessionTab("sandbox:a", "a1", "/workspace")
  expect(await entry({ openSessions: [open] })).toEqual({ type: "tab", tab: open })
})

// Tabs outlive their sessions too, and a folder full of them is exactly what a
// reset sandbox leaves behind.
test("open tabs whose sessions are gone are skipped, not landed on", async () => {
  const dead = sessionTab("sandbox:a", "a1", "/workspace")
  const live = sessionTab("sandbox:a", "a2", "/workspace")
  expect(await entry({ openSessions: [dead, live], gone: ["a1"] })).toEqual({ type: "tab", tab: live })
  expect(await entry({ openSessions: [dead], gone: ["a1"], recent: "ses_live" })).toEqual({
    type: "session",
    sessionId: "ses_live",
  })
  expect(await entry({ openSessions: [dead], gone: ["a1"] })).toEqual({ type: "new" })
})

test("a recorded session and an open draft both outrank an open tab", async () => {
  const open = sessionTab("sandbox:a", "a1", "/workspace")
  const draft = draftTab("sandbox:a", "d1", "/workspace")
  expect(await entry({ lastSession: "ses_1", openSessions: [open] })).toEqual({
    type: "session",
    sessionId: "ses_1",
  })
  expect(await entry({ openDraft: draft, openSessions: [open] })).toEqual({
    type: "draft",
    tab: draft,
  })
})

// The folder's own history is the last thing tried, so a folder that has never
// been opened in this app still lands on the session it was last worked in
// rather than on an empty draft.
test("a folder with no tabs at all falls back to its most recent session", async () => {
  expect(await entry({ recent: "ses_recent" })).toEqual({ type: "session", sessionId: "ses_recent" })
})

// The Work empty state has to say when a sandbox failed: the wait message
// otherwise leaves the user watching for a sandbox that already gave up.
const emptyItem = (id: string, runtime: SandboxesState["sandboxes"][number]["runtime"]) => ({
  config: { id, name: id, backend: "bwrap" as const, projectDir: "/home/user/project" },
  runtime,
})

const emptyState = (sandboxes: SandboxesState["sandboxes"], jobs: SandboxesState["jobs"] = []): SandboxesState => ({
  sandboxes,
  jobs,
})

test("the empty state offers to create the first sandbox", () => {
  expect(workspaceEmptyState("work", undefined)).toEqual({ message: "workspace.empty.none" })
  expect(workspaceEmptyState("work", emptyState([]))).toEqual({ message: "workspace.empty.none" })
  expect(
    workspaceEmptyState("code", emptyState([emptyItem("sandbox:a", { kind: "failed", message: "boom" })])),
  ).toEqual({ message: "workspace.empty.none" })
})

test("one sandbox still coming up keeps the wait message", () => {
  expect(workspaceEmptyState("work", emptyState([emptyItem("sandbox:a", { kind: "starting" })]))).toEqual({
    message: "workspace.empty.starting",
  })
  // A failure beside it does not interrupt a wait that is still true.
  expect(
    workspaceEmptyState(
      "work",
      emptyState([
        emptyItem("sandbox:a", { kind: "failed", message: "boom" }),
        emptyItem("sandbox:b", { kind: "starting" }),
      ]),
    ),
  ).toEqual({ message: "workspace.empty.starting" })
  // A create/reset job counts too: its sandbox's runtime reads "stopped"
  // while the job runs.
  expect(
    workspaceEmptyState(
      "work",
      emptyState(
        [emptyItem("sandbox:a", { kind: "stopped" })],
        [{ kind: "reset", id: "sandbox:a", startedAt: 0, status: "running" }],
      ),
    ),
  ).toEqual({ message: "workspace.empty.starting" })
})

test("a failed sandbox is called out with its message", () => {
  expect(
    workspaceEmptyState(
      "work",
      emptyState([
        emptyItem("sandbox:a", { kind: "stopped" }),
        emptyItem("sandbox:b", { kind: "failed", message: "sandbox server did not become healthy within 30000ms" }),
      ]),
    ),
  ).toEqual({
    message: "workspace.empty.failed",
    failure: { id: "sandbox:b", message: "sandbox server did not become healthy within 30000ms" },
  })
})

test("all sandboxes stopped is its own message", () => {
  expect(workspaceEmptyState("work", emptyState([emptyItem("sandbox:a", { kind: "stopped" })]))).toEqual({
    message: "workspace.empty.stopped",
  })
})

// Switching sides restores that side's last session; the sidebar has to land on
// the project that session lives in, or Projects sits unhighlighted and Pinned
// and Recents come up empty beside an open session.
test("selects the project a resumed session belongs to", () => {
  expect(
    sessionProjectSelection({
      server: "local" as ServerConnection.Key,
      directory: "/w/alpha",
      folders: ["/w/alpha", "/w/beta"],
    }),
  ).toEqual({ server: "local", directory: "/w/alpha" })
})

// A session can sit in a subdirectory of the project that owns it.
test("selects the folder that owns a nested session directory", () => {
  expect(
    sessionProjectSelection({
      server: "local" as ServerConnection.Key,
      directory: "/w/alpha/packages/core",
      folders: ["/w/alpha", "/w/beta"],
    }),
  ).toEqual({ server: "local", directory: "/w/alpha" })
})

// Nothing to select rather than a wrong guess: the session's directory has not
// loaded yet, or belongs to no project this server lists.
test("selects nothing when no project owns the session", () => {
  expect(
    sessionProjectSelection({ server: "local" as ServerConnection.Key, directory: undefined, folders: ["/w/alpha"] }),
  ).toBeUndefined()
  expect(
    sessionProjectSelection({
      server: "local" as ServerConnection.Key,
      directory: "/elsewhere/gone",
      folders: ["/w/alpha"],
    }),
  ).toBeUndefined()
})
