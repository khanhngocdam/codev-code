import type { Session } from "@opencode-ai/sdk/v2/client"
import { createEffect, createMemo, startTransition } from "solid-js"
import { produce } from "solid-js/store"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Binary } from "@opencode-ai/core/util/binary"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useGlobal } from "@/context/global"
import {
  loadHomeSessionIndex,
  retainHomeSessions,
  type HomeSessionEvents,
} from "@/context/global-sync/home-session-index"
import { useLanguage } from "@/context/language"
import { useLayout, type HomeProjectSelection, type LocalProject } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { usePinnedSessions } from "@/context/pinned-sessions"
import { orderPinnedRecords } from "@/components/pinned-sessions-list"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import {
  closeHomeProject,
  displayName,
  errorMessage,
  homeProjectDirectories,
  projectForSession,
  toggleHomeProjectSelection,
} from "@/pages/layout/helpers"
import { notifySessionTabsRemoved } from "@/components/titlebar-session-events"
import { usePlatform } from "@/context/platform"
import { pathKey } from "@/utils/path-key"
import { showToast } from "@/utils/toast"
import { sideForServerKey } from "@/workspace/side"
import { useWorkspaceFolder, useWorkspaceSide } from "@/workspace/tabs"
import { archiveHomeSession } from "./home-session-archive"
import { findOpenDraft } from "./home-draft-reuse"
import { shouldOpenSessionInBackground } from "./home-session-open"

export const HOME_SESSION_LIMIT = 64

export type HomeSessionRecord = {
  session: Session
  project: LocalProject
  projectName: string
}

export type OpenSessionOptions = { background?: boolean }

// Middle-click or Cmd+click on macOS (Ctrl+click elsewhere) opens a session
// tab in the background without navigating, matching browser conventions.
export function isBackgroundOpen(event: MouseEvent) {
  return shouldOpenSessionInBackground({
    button: event.button,
    mac: typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform),
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
  })
}

// Which project a window with no selection should open on: the one this server
// was last in, and only while it still lists it. A folder can be closed or
// removed between runs, and selecting a directory that is gone shows nothing at
// all — which is indistinguishable from the bug this seeding exists to fix.
export function homeSelectionSeed(input: { last?: string; projects: string[] }) {
  if (!input.last) return undefined
  return input.projects.some((worktree) => pathKey(worktree) === pathKey(input.last!)) ? input.last : undefined
}

export function buildHomeSessionRecords(input: {
  sessions: () => Session[]
  projectDirectories: () => string[]
  projects: () => LocalProject[]
  projectByID: () => Map<string, LocalProject>
}) {
  const directories = new Set(input.projectDirectories().map(pathKey))
  const sessions = input.sessions().filter((session) => directories.has(pathKey(session.directory)))
  return [...new Map(sessions.map((session) => [session.id, session] as const)).values()]
    .sort((a, b) => (b.time.updated ?? b.time.created) - (a.time.updated ?? a.time.created))
    .flatMap((session) => {
      const directory = pathKey(session.directory)
      const project =
        input
          .projects()
          .find(
            (item) =>
              pathKey(item.worktree) === directory || item.sandboxes?.some((sandbox) => pathKey(sandbox) === directory),
          ) ?? projectForSession(session, input.projects(), input.projectByID())
      if (!project) return []
      return {
        session,
        project,
        projectName: displayName(project),
      }
    })
}

// The project selection, the recent-session index, and the actions the home
// screen used to own privately. The persistent sidebar
// (packages/app/src/components/app-sidebar.tsx) and NewHome both call this, so
// the sidebar's "New" row and the home screen's "New session" button run the
// same code. Two callers means two sets of memos, which stay consistent because
// the selection lives in shared context and the session index is one TanStack
// query deduped by key.
//
// Anything that must run exactly once — command registration, the prefetch
// effect, search state — stays in NewHome.
export function createHomeModel() {
  const queryClient = useQueryClient()
  const sync = useServerSync()
  const layout = useLayout()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const dialog = useDialog()
  const language = useLanguage()
  const notification = useNotification()
  const pickDirectory = useDirectoryPicker()
  const pinned = usePinnedSessions()
  const platform = usePlatform()
  const folder = useWorkspaceFolder()
  const side = useWorkspaceSide()

  const selection = layout.home.selection

  // Fork: nothing the selected server owns can be on screen. Two ways to get
  // there, and both used to fall through to the *current* server, which put the
  // local machine's projects, pinned and recents under a Work sidebar:
  //
  //  - the selection belongs to the side that is not showing. Work has no
  //    server of its own until its first sandbox is ready, so the selection is
  //    still whatever Code left behind while one is being created or started;
  //  - it is on this side and exists, but is not connected — a sandbox
  //    restarting to apply a mounted folder is gone for a second or two.
  //
  // Nothing is a better answer than someone else's sessions: the Projects area
  // already says the sandbox is not ready, and the sections read empty beside
  // it. Both collapse to false on the web build, where every server is Code.
  const focusedUnavailable = createMemo(() => {
    if (sideForServerKey(selection().server) !== side()) return true
    return (
      !global.servers.list().some((conn) => ServerConnection.key(conn) === selection().server) &&
      server.retained.includes(selection().server)
    )
  })
  const focusedServer = createMemo(() => {
    if (focusedUnavailable()) return undefined
    return global.servers.list().find((conn) => ServerConnection.key(conn) === selection().server) ?? server.current
  })
  const focusedServerCtx = createMemo(() => {
    const conn = focusedServer()
    if (!conn) return
    return global.ensureServerCtx(conn)
  })
  const focusedSync = () => focusedServerCtx()?.sync ?? sync()
  const homeSessions = () => focusedSync().homeSessions
  // `layout.projects` is the *current* server's, so the unavailable case has to
  // answer before the fallback rather than through it.
  const projects = createMemo(() =>
    focusedUnavailable() ? [] : (focusedServerCtx()?.projects.list() ?? layout.projects.list()),
  )
  const recentlyClosed = createMemo(() =>
    focusedUnavailable() ? [] : (focusedServerCtx()?.projects.recentlyClosed() ?? layout.projects.recentlyClosed()),
  )
  const homedir = createMemo(() => focusedSync().data.path.home ?? "")
  // Per session, not a memo over the server config: `share` only appears on the
  // directory-scoped store (the session page reads the same one through
  // useSync -> ensureDirSyncContext). The server-level store has no `share` key
  // at all, so gating on it would offer Share on a server that has sharing
  // disabled, and the session page would then refuse to open the popover.
  function shareEnabled(session: Session) {
    const ctx = focusedServerCtx()
    if (!ctx) return false
    return ctx.sync.ensureDirSyncContext(session.directory).data.config.share !== "disabled"
  }
  const selectedProject = createMemo(() => projects().find((project) => project.worktree === selection().directory))
  const newSessionProject = createMemo(
    () =>
      selectedProject() ??
      projects().find((project) => project.worktree === focusedServerCtx()?.projects.last()) ??
      projects()[0],
  )
  const directories = (project: LocalProject) => [project.worktree, ...(project.sandboxes ?? [])]
  const projectDirectories = createMemo(() => {
    const project = selectedProject()
    // Fork: no project selected means no sessions, not every project's. The
    // union made Pinned and Recents a pile of every project on the server, so
    // sessions from a folder you were not in showed up — and, since a row is
    // marked open when its session has a tab anywhere and tab strips are
    // per-project, two rows in two different projects could look active at
    // once. Deselecting a project (clicking the selected one) is a real state,
    // and this is what it should show: nothing.
    if (!project) return []
    return directories(project)
  })

  const sessionEventLoad = useQuery(() => ({
    queryKey: homeSessions().eventsKey,
    queryFn: async (): Promise<HomeSessionEvents> => ({ sequence: 0, entries: [] }),
    initialData: { sequence: 0, entries: [] } satisfies HomeSessionEvents,
    enabled: false,
  }))
  const sessionLoad = useQuery(() => ({
    queryKey: homeSessions().indexKey,
    enabled: !!focusedServerCtx(),
    queryFn: async ({ signal }) => {
      const ctx = focusedServerCtx()
      if (!ctx) return { sessions: [], eventSequence: 0 }
      const cache = homeSessions()
      const eventSequence = cache.eventSequence()
      const index = await loadHomeSessionIndex(
        (input, options) => ctx.sdk.client.v2.session.list(input, options),
        eventSequence,
        signal,
      )
      cache.complete(eventSequence)
      return index
    },
    retry: false,
    staleTime: 30_000,
    refetchOnMount: true,
    refetchOnReconnect: true,
  }))

  const projectByID = createMemo(
    () => new Map(projects().flatMap((project) => (project.id ? [[project.id, project] as const] : []))),
  )
  // Unavailable, `homeSessions()` is the current server's cache and its query
  // is disabled, so this would hand the sidebar that server's sessions — the
  // same leak `projects` guards against, one layer down.
  const indexedSessions = createMemo(() =>
    focusedUnavailable()
      ? []
      : retainHomeSessions(
          homeSessions().sessions(sessionLoad.data, sessionEventLoad.data),
          HOME_SESSION_LIMIT,
          Date.now(),
        ),
  )
  const allRecords = createMemo(() =>
    buildHomeSessionRecords({
      sessions: indexedSessions,
      projectDirectories,
      projects,
      projectByID,
    }),
  )
  const records = createMemo(() => allRecords().slice(0, HOME_SESSION_LIMIT))
  // `records()` stays the whole list — the search field and anything else
  // counting sessions still wants it. The two splits below are what the
  // sidebar's Pinned / Recents sections and the View all grouping render.
  const pinnedIDs = createMemo(() => pinned?.ids(selection().server) ?? [])
  const pinnedRecords = createMemo(() => orderPinnedRecords(records(), pinnedIDs()))
  const recentRecords = createMemo(() => {
    const ids = new Set(pinnedIDs())
    return records().filter((record) => !ids.has(record.session.id))
  })
  const isPinned = (session: Session) => pinnedIDs().includes(session.id)
  const togglePin = (session: Session) => pinned?.toggle(selection().server, session.id)
  // Fork: the sidebar's sessions in the order it renders them — Pinned above
  // Recents — which is the list "the one below this" refers to when a delete
  // has to pick where to land.
  const listedSessions = () => [...pinnedRecords(), ...recentRecords()].map((record) => record.session)

  function setSelection(next: HomeProjectSelection) {
    layout.home.setSelection(next)
  }

  // Fork: open on the project you were last in. The stored selection carries a
  // server but no directory until something picks one, and with the union above
  // gone that would leave a fresh window's sidebar empty. Seeded once per model
  // so a later deselection stays deselected — the guard is what separates "not
  // chosen yet" from "deliberately cleared", which the selection itself cannot
  // express.
  let seededSelection = false
  createEffect(() => {
    if (seededSelection) return
    if (selection().directory) {
      seededSelection = true
      return
    }
    const seed = homeSelectionSeed({
      last: focusedServerCtx()?.projects.last(),
      projects: projects().map((project) => project.worktree),
    })
    if (!seed) return
    seededSelection = true
    setSelection({ server: selection().server, directory: seed })
  })

  // Keeps the selection pointing at a server that still exists. Idempotent, so
  // it is safe with both the sidebar and the home screen holding a model.
  //
  // Fork: existing, not connected. A sandbox restarting to apply a mount is
  // absent from the list for a second or two, and moving the selection off it
  // sent the sidebar to the local server — then back again, which is a jump the
  // user did not ask for either way. Retained servers hold their selection and
  // the sections render empty until they answer again.
  createEffect(() => {
    const list = global.servers.list()
    if (list.some((conn) => ServerConnection.key(conn) === selection().server)) return
    if (server.retained.includes(selection().server)) return
    const conn = list.find((conn) => ServerConnection.key(conn) === server.key) ?? list[0]
    if (conn) setSelection({ server: ServerConnection.key(conn) })
  })

  function focusServer(conn: ServerConnection.Any) {
    setSelection({ server: ServerConnection.key(conn) })
  }

  function selectProject(conn: ServerConnection.Any, directory: string) {
    const key = ServerConnection.key(conn)
    if (global.servers.health[key]?.healthy === false) return
    if (
      !global
        .ensureServerCtx(conn)
        .projects.list()
        .some((project) => project.worktree === directory)
    )
      return
    // Fork: with the desktop's Code/Work split every project owns a tab strip
    // of its own — a mounted folder of a sandbox on Work, a project of a
    // server on Code — so selecting it is a move rather than a highlight:
    // select instead of toggling (a cleared directory would silently send the
    // strip to the side's default folder) and go where that folder was left.
    // On web the strip is upstream's one undivided list, so a click keeps
    // upstream's toggle.
    if (platform.sandboxes) {
      setSelection({ server: key, directory })
      // The selection is what the sidebar renders, so it moves now; where the
      // folder sends you is settled a beat later, once its candidates have been
      // checked against the server.
      void folder.enterFolder(key, directory)
      return
    }
    setSelection(toggleHomeProjectSelection(selection(), key, directory))
  }

  function addProjects(conn: ServerConnection.Any, directories: string[]) {
    const directory = directories[0]
    if (!directory) return
    const ctx = global.ensureServerCtx(conn)
    directories.forEach(ctx.projects.open)
    ctx.projects.touch(directory)
    setSelection({ server: ServerConnection.key(conn), directory })
  }

  function openNewSession() {
    const conn = focusedServer()
    const project = newSessionProject()
    if (!conn || !project) return
    openProjectNewSession(conn, project.worktree)
  }

  function openProjectNewSession(conn: ServerConnection.Any, directory: string) {
    const ctx = global.ensureServerCtx(conn)
    ctx.projects.open(directory)
    ctx.projects.touch(directory)
    const server = ServerConnection.key(conn)
    // Focus the draft this project already has open rather than stacking a
    // second empty one beside it. LaunchNewSession does the same at boot; this
    // extends it to every deliberate "New session".
    const existing = findOpenDraft(tabs.store, { server, directory })
    if (existing) {
      tabs.select(existing)
      return
    }
    // Fork: returned for the same reason openSession's transition is.
    return tabs.newDraft({ server, directory })
  }

  function editProject(conn: ServerConnection.Any, project: LocalProject) {
    void import("@/components/dialog-edit-project-v2").then((x) => {
      void dialog.show(() => <x.DialogEditProjectV2 server={conn} project={project} />)
    })
  }

  function closeProject(conn: ServerConnection.Any, directory: string) {
    const next = closeHomeProject(
      selection(),
      ServerConnection.key(conn),
      global.ensureServerCtx(conn).projects,
      directory,
    )
    if (next) setSelection(next)
  }

  function unseenCount(conn: ServerConnection.Any, project: LocalProject) {
    const state = notification.ensureServerState(ServerConnection.key(conn))
    return directories(project).reduce((total, directory) => total + state.project.unseenCount(directory), 0)
  }

  function clearNotifications(conn: ServerConnection.Any, project: LocalProject) {
    const state = notification.ensureServerState(ServerConnection.key(conn))
    directories(project)
      .filter((directory) => state.project.unseenCount(directory) > 0)
      .forEach((directory) => state.project.markViewed(directory))
  }

  function openSession(session: Session, options?: OpenSessionOptions) {
    const directoryKey = pathKey(session.directory)
    const project =
      projects().find(
        (item) =>
          pathKey(item.worktree) === directoryKey ||
          item.sandboxes?.some((sandbox) => pathKey(sandbox) === directoryKey),
      ) ?? projectForSession(session, projects(), projectByID())
    const conn = focusedServer()
    if (!conn) return
    const directory = project?.worktree ?? session.directory
    const ctx = global.ensureServerCtx(conn)
    ctx.projects.open(directory)
    if (options?.background) {
      tabs.addSessionTab({ server: ServerConnection.key(conn), sessionId: session.id, directory })
      return
    }
    ctx.projects.touch(directory)
    // Fork: returned so a caller that must not act until the route has moved
    // can await it — deleteSession drops the old tabs only once this lands.
    return startTransition(() => {
      const tab = tabs.addSessionTab({ server: ServerConnection.key(conn), sessionId: session.id, directory })
      tabs.select(tab)
    })
  }

  function reportFailure(error: unknown, title = language.t("common.requestFailed")) {
    showToast({ title, description: errorMessage(error, language.t("common.requestFailed")) })
  }

  // The recents index is normally corrected by session lifecycle events, but
  // the local sidecar's /event stream does not publish them — verified against
  // a running app: neither creating nor archiving a session emits anything on
  // /event. So a row a menu action just changed would sit there stale until
  // something happened to refetch. Invalidate the index instead; it is one
  // request against a local server, and it refreshes every mounted list at
  // once (the sidebar and the home screen hold separate models over one key).
  function refreshIndex() {
    void queryClient.invalidateQueries({ queryKey: homeSessions().indexKey, exact: true })
  }

  async function archiveSession(session: Session) {
    const conn = focusedServer()
    const ctx = focusedServerCtx()
    if (!conn || !ctx) return
    const [, setStore] = ctx.sync.child(session.directory)
    await archiveHomeSession({
      server: ServerConnection.key(conn),
      session,
      archive: (sessionID) =>
        ctx.sdk.client.session.update({
          directory: session.directory,
          sessionID,
          time: { archived: Date.now() },
        }),
      // Only runs when the update succeeded, so the index update belongs here
      // rather than after the await, where a failed archive would still hide
      // the row.
      remove: () => {
        setStore(
          produce((draft) => {
            const match = Binary.search(draft.session, session.id, (s) => s.id)
            if (match.found) draft.session.splice(match.index, 1)
          }),
        )
        refreshIndex()
      },
      onError: reportFailure,
    })
  }

  async function renameSession(session: Session, title: string) {
    const ctx = focusedServerCtx()
    if (!ctx) return
    const updated = await ctx.sdk.client.session
      .update({ directory: session.directory, sessionID: session.id, title })
      .then(() => true)
      .catch((error: unknown) => {
        reportFailure(error)
        return false
      })
    if (!updated) return
    refreshIndex()
  }

  async function deleteSession(session: Session) {
    const conn = focusedServer()
    const ctx = focusedServerCtx()
    if (!conn || !ctx) return
    // Fork: snapshotted before the request, so where the delete lands is
    // decided from the list the user was looking at when they confirmed it —
    // the delete itself refreshes the index this is derived from.
    const listed = listedSessions()
    const [store, setStore] = ctx.sync.child(session.directory)
    const deleted = await ctx.sdk.client.session
      .delete({ directory: session.directory, sessionID: session.id })
      .then((response) => response.data)
      .catch((error: unknown) => {
        reportFailure(error, language.t("session.delete.failed.title"))
        return false
      })
    if (!deleted) return

    // Deleting a session takes its children with it, so evict the whole subtree
    // locally — otherwise a tab open on a child outlives the session it shows.
    const known = store.session ?? []
    const removed = descendantIDs(known, session.id)
    setStore(produce((draft) => (draft.session = draft.session.filter((item) => !removed.has(item.id)))))
    // A deleted session takes its pin with it. `orderPinnedRecords` would drop
    // the id from the rendered list anyway, but leaving it stored means the pin
    // silently returns if the id is ever reused, and the subtree's children may
    // be pinned too.
    removed.forEach((id) => pinned?.remove(ServerConnection.key(conn), id))
    refreshIndex()
    // Fork: the deleted session's tab goes with it, but the route stayed where
    // it was — which left the window on a session that no longer exists,
    // reading "This session cannot be found" with nothing to do but close the
    // tab. Land on the row below it in the sidebar instead, and on a new
    // session in the same project when the delete emptied the list. Deleting a
    // session that was not on screen, or one belonging to a server the route is
    // not on, moves nobody.
    //
    // Ahead of dropping the tabs, and awaited, because the titlebar keeps a tab
    // for whatever session the route names: leaving first and removing second
    // means the route never names a session with no tab, which is the state
    // that had it mint the deleted session a fresh, titleless tab — the
    // "Unknown Session" left behind in the strip.
    const route = layout.route()
    const leaving =
      route.type === "session" && route.server === ServerConnection.key(conn) && removed.has(route.sessionId)
    if (leaving) {
      const next = sessionAfterRemoval(listed, session.id, removed)
      if (next) await openSession(next)
      else await openProjectNewSession(conn, session.directory)
    }

    notifySessionTabsRemoved({
      server: ServerConnection.key(conn),
      directory: session.directory,
      sessionIDs: [...removed],
    })
  }

  function chooseProject(conn: ServerConnection.Any) {
    if (global.servers.health[ServerConnection.key(conn)]?.healthy === false) return

    pickDirectory({
      server: conn,
      title: language.t("command.project.open"),
      multiple: true,
      onSelect: (result) => addProjects(conn, homeProjectDirectories(result)),
    })
  }

  return {
    selection,
    focusedServer,
    focusedServerCtx,
    homeSessions,
    projects,
    recentlyClosed,
    homedir,
    shareEnabled,
    selectedProject,
    newSessionProject,
    projectDirectories,
    sessionLoad,
    projectByID,
    allRecords,
    records,
    pinnedIDs,
    pinnedRecords,
    recentRecords,
    isPinned,
    togglePin,
    setSelection,
    focusServer,
    selectProject,
    addProjects,
    openNewSession,
    openProjectNewSession,
    editProject,
    closeProject,
    unseenCount,
    clearNotifications,
    openSession,
    chooseProject,
    archiveSession,
    renameSession,
    deleteSession,
  }
}

// Fork: where deleting the session on screen lands — the row below it in the
// sidebar's own list. The scan wraps, which is what turns deleting the bottom
// row into the top one rather than into nothing.
//
// Skipping the ids the delete took is what stops the wrap from coming all the
// way back around to the deleted session itself, which is the only candidate
// left when it was the only row. That is the caller's cue to open a new session
// instead, and the one case this answers undefined for. The set covers the
// whole subtree rather than the one id, which costs nothing and does not depend
// on child sessions staying out of the index the list is built from.
//
// Indexed by the deleted session rather than by the session on screen, because
// those differ whenever a child session is open and its parent is deleted, and
// a child is not a row. A deleted session the list does not hold — one past the
// rendered cap — starts the scan at the top for the same reason: it has no row
// below it, and the top of the list is the honest answer.
export function sessionAfterRemoval(listed: Session[], deletedID: string, removed: ReadonlySet<string>) {
  const index = listed.findIndex((session) => session.id === deletedID)
  return listed
    .map((_, step) => listed[(index + 1 + step) % listed.length]!)
    .find((session) => !removed.has(session.id))
}

// Exported for the same reason buildHomeSessionRecords is: it is the rule that
// decides how much a delete takes with it, and it is worth testing on its own.
export function descendantIDs(sessions: Session[], rootID: string) {
  const byParent = new Map<string, string[]>()
  for (const item of sessions) {
    if (!item.parentID) continue
    const siblings = byParent.get(item.parentID)
    if (siblings) {
      siblings.push(item.id)
      continue
    }
    byParent.set(item.parentID, [item.id])
  }

  const removed = new Set([rootID])
  const stack = [rootID]
  while (stack.length) {
    const parentID = stack.pop()
    if (!parentID) continue
    for (const child of byParent.get(parentID) ?? []) {
      if (removed.has(child)) continue
      removed.add(child)
      stack.push(child)
    }
  }
  return removed
}
