import { ServerConnection } from "@/context/server"
import { tabKey, type Tab } from "@/context/tabs"
import type { SandboxesState } from "@/sandbox/types"
import { pathKey } from "@/utils/path-key"
import { workspaceWaiting } from "./waiting"

// The desktop app is split into two workspaces: Code, everything that runs on
// a normal server (the local sidecar, WSL servers, remote and SSH servers), and
// Work, the sandboxes. Each side owns its own sidebar, its own session tabs and
// its own last-visited session; a sandbox never shows up under Code and a plain
// server never under Work.
export type WorkspaceSide = "code" | "work"

export const WORKSPACE_SIDES = ["code", "work"] as const

// A persisted "work" from a build or a profile that has no Work side must not
// strand the sidebar there. Pass workSideAvailable()'s answer, not raw platform
// support: with Work hidden the tab strip is gone, so a stranded side would
// leave the user on sandbox servers with no way back to Code.
export function effectiveSide(side: WorkspaceSide, workAvailable: boolean): WorkspaceSide {
  return workAvailable ? side : "code"
}

// Whether the Work side exists for this user at all — it gates both the side
// itself and the Code/Work tab strip, which is furniture with only one side to
// pick.
//
// The preference (Settings → General → Advanced → Show Work) is on by default,
// so every sandbox-capable build has a Work side unless the user turns it off.
// Turned off, a profile that has never made a sandbox sees no Work side and no
// strip, and reaches the feature through Settings → Servers → + → Add sandbox.
// Owning a sandbox shows Work whatever the preference says — hiding the side its
// servers live on would strand them.
//
// `sandboxes` is undefined until the list arrives over IPC, which reads the
// same as "none" but must not be treated as one: collapsing on unknown bounced
// the sidebar to Code on every launch and in the beat after the first sandbox
// was created. Unknown keeps Work, and the real answer lands a round trip later
// — the main process answers getState() synchronously, so that window is
// sub-frame in practice.
export function workSideAvailable(input: {
  sandboxesSupported: boolean
  preference: boolean
  sandboxes: { config: { id: string } }[] | undefined
}) {
  if (!input.sandboxesSupported) return false
  if (input.preference) return true
  return !input.sandboxes || input.sandboxes.length > 0
}

// The sandbox key format (sandbox:<name>) is persisted in the main-process
// store and as the default-server key, so it is a stable thing to test.
export function sideForServerKey(key: string): WorkspaceSide {
  return key.startsWith("sandbox:") ? "work" : "code"
}

export function sideForServer(conn: ServerConnection.Any): WorkspaceSide {
  return conn.type === "sidecar" && conn.variant === "sandbox" ? "work" : "code"
}

export function serversForSide(servers: ServerConnection.Any[], side: WorkspaceSide) {
  return servers.filter((conn) => sideForServer(conn) === side)
}

export function tabsForSide(tabs: Tab[], side: WorkspaceSide) {
  return tabs.filter(inSide(side))
}

// What the tab strip is showing. Code is one list for the whole side, the way
// it has always been. Work is one list per (sandbox, mounted folder): a sandbox
// exposes its project folder plus every extra mount as its own project, and a
// session belongs to exactly one of them, so a shared strip made two unrelated
// folders read as one workspace.
//
// `folders` is the sandbox's open project list, needed because a session can
// sit in a subdirectory of a folder rather than at its root.
export type TabScope =
  | { type: "side"; side: WorkspaceSide }
  | { type: "folder"; server: ServerConnection.Key; directory: string; folders: string[] }

// Which of `folders` owns `directory`: itself, or the deepest one it sits under.
// The prefix test stops at a path boundary so /mnt/foo does not swallow
// /mnt/foo-2 — a real pair, since mount guest names dedup with a -2 suffix.
export function folderForDirectory(directory: string | undefined, folders: string[]) {
  if (!directory) return
  const key = pathKey(directory)
  const exact = folders.find((folder) => pathKey(folder) === key)
  if (exact) return exact
  return folders
    .filter((folder) => key.startsWith(`${pathKey(folder)}/`))
    .sort((a, b) => pathKey(b).length - pathKey(a).length)[0]
}

// The project a session belongs to, as the sidebar reckons it: the folder of the
// server's project list that owns the session's directory, which is not always
// the directory itself — a session can sit in a subdirectory of one.
//
// Pure and separate from useWorkspaceSwitch for the same reason folderEntry is:
// the Work side has no sandbox platform in the web e2e harness, so this decision
// cannot be driven from a browser and is the part worth pinning down.
export function sessionProjectSelection(input: {
  server: ServerConnection.Key
  directory: string | undefined
  folders: string[]
}) {
  if (!input.directory) return undefined
  const owner = folderForDirectory(input.directory, input.folders)
  if (!owner) return undefined
  return { server: input.server, directory: owner }
}

export function tabsForScope(tabs: Tab[], scope: TabScope) {
  return tabs.filter(inScope(scope))
}

// What the strip shows next, given what it showed before. Pure and separate
// from useWorkspaceScope for the same reason folderEntry is: the Work side
// cannot be driven from the web e2e harness, and this decision chain is the
// part worth pinning down.
//
// Both sides scope the strip to one folder of the sidebar's selected server —
// a mounted folder of one sandbox on Work, a project of one server on Code.
// The caller passes no `selected` on the web build, whose strip stays
// upstream's single list.
//
// The previous scope matters in exactly one case: the selected server's
// connection is missing — a sandbox restarting to apply a mounted folder —
// and the strip holds the folder scope it had rather than widening to the
// whole side and narrowing again. The hold is gated on the previous scope's
// server belonging to the side on screen: the selection also resolves to
// nothing right after a side switch, and every existing sandbox is retained,
// so an ungated hold pinned the sandbox's folder scope under Code — the strip
// went on showing Work's tabs while every Code tab was filtered out.
export function nextTabScope(input: {
  side: WorkspaceSide
  previous: TabScope | undefined
  // Servers that exist whether or not they are connected right now; the hold
  // is only for a server that is coming back, never one that was removed.
  retained: string[]
  // The selected server with its folder list and the folder to scope to,
  // resolved by the caller; absent while its connection is away, before one
  // is selected, and always on web.
  selected?: { server: ServerConnection.Key; directory?: string; folders: string[] }
}): TabScope {
  if (!input.selected) {
    if (
      input.previous?.type === "folder" &&
      sideForServerKey(input.previous.server) === input.side &&
      input.retained.includes(input.previous.server)
    )
      return input.previous
    // Nothing selected yet — a sandbox still starting, or the last one
    // removed. The side scope keeps the old behaviour for a state the sidebar
    // already reports through WorkspaceEmpty.
    return { type: "side", side: input.side }
  }
  if (!input.selected.directory) return { type: "side", side: input.side }
  return {
    type: "folder",
    server: input.selected.server,
    directory: input.selected.directory,
    folders: input.selected.folders,
  }
}

// Where selecting a mounted folder lands. Split out of the hook because the
// Work side cannot be driven from the web e2e harness — that build has no
// sandbox platform at all, so effectiveSide collapses it to Code — and this
// chain is the part worth pinning down.
//
// Every session candidate is checked against the server before it is used.
// Both of them outlive the session they name: resetting a sandbox re-clones
// its disk and takes every session with it, and a session can be deleted from
// anywhere while its tab and the folder's recorded history stay behind.
// Navigating to one of those is what put "This session cannot be found" in
// front of anyone selecting a folder they had not opened in a while — a dead
// end, since the only thing that page offers is closing the tab.
export async function folderEntry(input: {
  lastSession?: string
  serverExists: boolean
  openDraft?: Tab
  openSessions?: Tab[]
  // Whether the server still has this session. Only a definite "gone" drops a
  // candidate: a server that cannot be reached this second must not cost the
  // user the session they were in.
  exists: (sessionId: string) => Promise<boolean>
  // The folder's most recently used session, as the server reports it. Asked
  // for only once nothing above survives, because it costs a session list
  // load, and it is the step that gets a folder whose tabs and history have
  // all gone stale back to something real.
  recentSession: () => Promise<string | undefined>
}) {
  // A recorded session whose server has gone away falls through rather than
  // navigating to a dead route.
  if (input.lastSession && input.serverExists && (await input.exists(input.lastSession)))
    return { type: "session" as const, sessionId: input.lastSession }
  if (input.openDraft) return { type: "draft" as const, tab: input.openDraft }
  // A folder can hold open session tabs and still have no recorded history —
  // every folder does the first time it is opened after per-folder strips
  // shipped. Landing on a tab that is already there beats minting an empty
  // draft beside it. The whole list rather than the first match, because a
  // folder left over from a reset sandbox holds nothing but dead tabs and the
  // live one can be anywhere in it.
  for (const tab of input.openSessions ?? []) {
    if (tab.type !== "session") continue
    if (await input.exists(tab.sessionId)) return { type: "tab" as const, tab }
  }
  const recent = await input.recentSession()
  if (recent) return { type: "session" as const, sessionId: recent }
  return { type: "new" as const }
}

export function reorderWithinScope(tabs: Tab[], scope: TabScope, keys: string[]) {
  return reorderWithin(tabs, keys, inScope(scope))
}

function inSide(side: WorkspaceSide) {
  return (tab: Tab) => sideForServerKey(tab.server) === side
}

function inScope(scope: TabScope) {
  if (scope.type === "side") return inSide(scope.side)
  return (tab: Tab) => {
    if (tab.server !== scope.server) return false
    // A tab whose folder cannot be resolved — a session tab that has not
    // learned its directory yet, or one pointing at a folder the sandbox no
    // longer lists — shows in every folder of its own sandbox. Being visible
    // in the wrong folder for a moment is recoverable; being invisible in all
    // of them is not, and an unresolved tab is exactly the one that has never
    // rendered and so has had no chance to learn where it belongs.
    const folder = folderForDirectory(tab.directory, scope.folders)
    if (!folder) return true
    return pathKey(folder) === pathKey(scope.directory)
  }
}

// Which server the sidebar should focus after a switch. Keeping the current
// selection when it already belongs to the side matters: switching away and
// back should land where you left, not reset to the first server.
export function selectionForSide(
  servers: ServerConnection.Any[],
  side: WorkspaceSide,
  current: ServerConnection.Key | undefined,
) {
  const available = serversForSide(servers, side)
  const kept = available.find((conn) => ServerConnection.key(conn) === current)
  return kept ?? available[0]
}

// Whether removing this server empties the Work side. Answered from the list
// as it stands *before* the removal lands — the sandbox list updates over IPC a
// beat later, so reading it afterwards is a race.
export function leavesWorkEmpty(sandboxes: { config: { id: string } }[], removed: string) {
  return sideForServerKey(removed) === "work" && !sandboxes.some((item) => item.config.id !== removed)
}

// What the Work empty state says while the side has no ready sandbox. A
// sandbox still coming up wins — a starting runtime, or any create/reset job,
// whose runtime reads "stopped" while it runs — because one sandbox on its way
// is enough for the wait message to be true. Only then is a failed sandbox
// called out, with its runtime message so the user is not left waiting on a
// boot that already gave up; a side whose sandboxes are all deliberately
// stopped is the fallback.
export function workspaceEmptyState(
  side: WorkspaceSide,
  state: SandboxesState | undefined,
): {
  message: "workspace.empty.none" | "workspace.empty.starting" | "workspace.empty.failed" | "workspace.empty.stopped"
  failure?: { id: string; message: string }
} {
  const sandboxes = state?.sandboxes ?? []
  if (side !== "work" || !sandboxes.length) return { message: "workspace.empty.none" }
  if (workspaceWaiting(side, state)) return { message: "workspace.empty.starting" }
  const failure = sandboxes.flatMap((item) =>
    item.runtime.kind === "failed" ? [{ id: item.config.id, message: item.runtime.message }] : [],
  )[0]
  if (failure) return { message: "workspace.empty.failed", failure }
  return { message: "workspace.empty.stopped" }
}

// The tab strip only renders one side, so it can only ever reorder that side's
// keys. Splice the new order back into the slots those tabs already occupy and
// leave the other side untouched — tabs.reorder() rejects a list that is not
// the full set, so without this a drag inside a filtered strip is a silent
// no-op.
export function reorderWithinSide(tabs: Tab[], side: WorkspaceSide, keys: string[]) {
  return reorderWithin(tabs, keys, inSide(side))
}

function reorderWithin(tabs: Tab[], keys: string[], scoped: (tab: Tab) => boolean) {
  const moved = keys.flatMap((key) => {
    const tab = tabs.find((item) => tabKey(item) === key)
    return tab && scoped(tab) ? [tab] : []
  })
  if (moved.length !== tabs.filter(scoped).length) return tabs.map(tabKey)
  const queue = [...moved]
  return tabs.map((tab) => tabKey(scoped(tab) ? queue.shift()! : tab))
}
