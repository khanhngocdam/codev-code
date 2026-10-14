import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createEffect, createMemo, For, Show, type Accessor } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { findOpenDraft } from "@/pages/home-draft-reuse"
import { isLocalSessionNotFoundError, isSessionNotFoundError } from "@/utils/server-errors"
import { sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { useSandboxes } from "@/sandbox/context"
import { isPlaceholderSandbox } from "@/sandbox/projects"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import {
  effectiveSide,
  folderEntry,
  folderForDirectory,
  leavesWorkEmpty,
  nextTabScope,
  selectionForSide,
  sessionProjectSelection,
  sideForServer,
  WORKSPACE_SIDES,
  workSideAvailable,
  workspaceEmptyState,
  type TabScope,
  type WorkspaceSide,
} from "./side"

// The slice of a server ctx these read, structural for the same reason
// src/sandbox/projects.ts is: it keeps the folder logic testable without
// standing up a whole ctx.
type FolderServerCtx = {
  projects: { list: () => { worktree: string }[] }
  sync: { data: { path: { directory: string; worktree: string } } }
}

// A sandbox's own project folder, as the guest reports its working directory.
// Deliberately not projects.list()[0]: projects.open() prepends, so that is
// whichever mount was added most recently, not the folder the sandbox was
// created with. Exported because the project row's menu asks the same question
// — that folder is the one that cannot be unmounted.
export function primaryFolder(ctx: FolderServerCtx) {
  return ctx.sync.data.path.directory || ctx.sync.data.path.worktree || undefined
}

// The folder a server's strip scopes to when neither the screen nor the
// sidebar picks one. A sandbox owns the folder it was created with; a Code
// server has no such folder, so its last-used project stands in, then its
// first. The last-used worktree is resolved through the folder list because
// it can name a project that has since been closed.
function defaultFolder(
  side: WorkspaceSide,
  ctx: FolderServerCtx & { projects: { last: () => string | undefined } },
  folders: string[],
) {
  if (side === "work") return primaryFolder(ctx)
  return folderForDirectory(ctx.projects.last(), folders) ?? folders[0]
}

// Whether this profile has a Work side at all — see workSideAvailable. Gates
// both the side and the Code/Work strip, so the two can never disagree.
export function useWorkAvailable() {
  const platform = usePlatform()
  const settings = useSettings()
  const sandboxes = useSandboxes()
  return createMemo(() =>
    workSideAvailable({
      sandboxesSupported: !!platform.sandboxes,
      preference: settings.general.showWork(),
      sandboxes: sandboxes.state.data?.sandboxes,
    }),
  )
}

// The side everything should actually render, as opposed to the side that
// happens to be persisted. Read this rather than layout.home.workspace().
export function useWorkspaceSide() {
  const layout = useLayout()
  const available = useWorkAvailable()
  return createMemo(() => effectiveSide(layout.home.workspace(), available()))
}

// Where selecting a mounted folder sends you. Its own hook rather than part of
// useWorkspaceSwitch because home-model calls it, and it should not have to
// satisfy that hook's dialog and sandbox-list dependencies.
export function useWorkspaceFolder() {
  const layout = useLayout()
  const global = useGlobal()
  const tabs = useTabs()
  const navigate = useNavigate()

  // Resolving a destination now asks the server whether its candidates are
  // still there, so two folder selections can be in flight at once. The later
  // one wins whichever order they answer in: it is the folder the user is
  // looking at.
  let entered = 0

  // Same chain enter() uses for a side, one folder down: the session you were
  // last in there, else the draft that folder already has open, else one of its
  // open tabs, else the last session the server has for it, else a new one.
  const enterFolder = async (server: ServerConnection.Key, directory: string) => {
    const attempt = ++entered
    const conn = global.servers.list().find((item) => ServerConnection.key(item) === server)
    const entry = await folderEntry({
      lastSession: layout.home.folderSession(server, directory),
      serverExists: !!conn,
      openDraft: findOpenDraft(tabs.store, { server, directory }),
      openSessions: conn ? openSessionsIn(conn, server, directory) : undefined,
      exists: (sessionId) => (conn ? sessionAlive(conn, sessionId) : Promise.resolve(false)),
      recentSession: () => (conn ? recentFolderSession(conn, directory) : Promise.resolve(undefined)),
    })
    if (attempt !== entered) return
    if (entry.type === "session") {
      navigate(sessionHref(server, entry.sessionId))
      return
    }
    if (entry.type === "draft" || entry.type === "tab") {
      tabs.select(entry.tab)
      return
    }
    void tabs.newDraft({ server, directory })
  }

  // Whether the server still has this session. Resolve answers from the cache
  // when it can, so this is usually free; anything other than a definite
  // not-found counts as alive, because a server that is briefly unreachable is
  // no reason to abandon the session someone was working in.
  const sessionAlive = (conn: ServerConnection.Any, sessionId: string) =>
    global
      .ensureServerCtx(conn)
      .sync.session.resolve(sessionId)
      .then(
        () => true,
        (error: unknown) => !isSessionNotFoundError(error, sessionId) && !isLocalSessionNotFoundError(error, sessionId),
      )

  // The folder's most recently used session, straight from the server rather
  // than from anything the app recorded — the step that gets a folder whose
  // tabs and history are all stale back to a real session instead of an error
  // page. Child sessions are the agent's own work, not somewhere to land.
  const recentFolderSession = async (conn: ServerConnection.Any, directory: string) => {
    const ctx = global.ensureServerCtx(conn)
    await ctx.sync.project.loadSessions(directory).catch(() => {})
    // bootstrap: false — selecting a folder should not drag a whole directory
    // context up with it; loadSessions has already filled the list this reads.
    return ctx.sync
      .peek(directory, { bootstrap: false })[0]
      .session.filter((session) => !session.parentID && !session.time.archived)
      .sort((a, b) => (b.time.updated ?? b.time.created) - (a.time.updated ?? a.time.created))[0]?.id
  }

  // The session tabs that resolve to exactly this folder, in strip order.
  // Resolved through the same folders list the strip uses, so the tab landed on
  // is always one the strip will be showing. Deliberately skips tabs whose
  // folder is unknown — those are visible in every folder of their server, so
  // picking one could send you to a tab that belongs elsewhere the moment it
  // resolves.
  const openSessionsIn = (conn: ServerConnection.Any, server: ServerConnection.Key, directory: string) => {
    const folders = global
      .ensureServerCtx(conn)
      .projects.list()
      .map((project) => project.worktree)
    return tabs.store.filter(
      (tab) =>
        tab.type === "session" && tab.server === server && folderForDirectory(tab.directory, folders) === directory,
    )
  }

  return { enterFolder, sessionAlive }
}

// What the tab strip shows. Each side narrows to one folder of the sidebar's
// selected server — a mounted folder of one sandbox on Work, a project of one
// server on Code — resolved from the folder on screen first, so the strip
// always contains the session you are looking at: a deep link, a
// command-palette jump or a reopened tab pulls the strip to its own folder
// instead of leaving the active tab out of view. Only when nothing is on screen
// does the sidebar's selected project decide, and failing that the side's
// default folder — the strip is never unscoped. On web, which has no Code/Work
// split, the strip stays upstream's one list for everything.
export function useWorkspaceScope(routeDirectory: () => string | undefined): Accessor<TabScope> {
  const layout = useLayout()
  const global = useGlobal()
  const server = useServer()
  const platform = usePlatform()
  const side = useWorkspaceSide()

  const selected = createMemo(() => {
    // Sandboxes are desktop-only; without them there is no Code/Work split and
    // the strip keeps upstream's behaviour, one list for every server.
    if (!platform.sandboxes) return
    const key = layout.home.selection().server
    const conn = global.servers.list().find((item) => ServerConnection.key(item) === key)
    if (!conn || sideForServer(conn) !== side()) return
    return { key: ServerConnection.key(conn), ctx: global.ensureServerCtx(conn) }
  })

  // The decision lives in nextTabScope (side.ts) with the tests: it holds a
  // restarting sandbox's folder scope still, but only while its side is still
  // showing — selected() is also empty right after a side switch, and holding
  // there kept Work's tabs on the strip while every Code tab was filtered out.
  const scope = createMemo<TabScope>((previous) => {
    const current = selected()
    const folders = current ? current.ctx.projects.list().map((project) => project.worktree) : []
    return nextTabScope({
      side: side(),
      previous,
      retained: server.retained,
      selected: current && {
        server: current.key,
        folders,
        directory:
          folderForDirectory(routeDirectory(), folders) ??
          folderForDirectory(layout.home.selection().directory, folders) ??
          defaultFolder(side(), current.ctx, folders),
      },
    })
  })

  // Remember where each folder was left. Recorded here rather than beside the
  // per-side recorder in context/layout.tsx because that effect cannot see a
  // session's folder, while this one has already resolved it.
  createEffect(() => {
    const current = scope()
    if (current.type !== "folder") return
    const route = layout.route()
    if (route.type !== "session" || route.server !== current.server) return
    if (layout.home.folderSession(current.server, current.directory) === route.sessionId) return
    layout.home.recordFolderSession(current.server, current.directory, route.sessionId)
  })

  return scope
}

// Code and Work are the same UI pointed at different servers, so switching one
// is: move the sidebar's selection to a server on that side, then go wherever
// that side was last. Everything below the tabs — projects, pinned, recents,
// the home page — already derives from that selection.
export function useWorkspaceSwitch() {
  const layout = useLayout()
  const global = useGlobal()
  const navigate = useNavigate()
  const dialog = useDialog()
  const sandboxes = useSandboxes()
  const side = useWorkspaceSide()
  const folder = useWorkspaceFolder()

  // A sandbox that exists but is still starting counts: the Work side should
  // show it coming up, not offer to create a second one.
  const hasSandbox = () => (sandboxes.state.data?.sandboxes.length ?? 0) > 0

  const enter = async (side: WorkspaceSide) => {
    layout.home.setWorkspace(side)
    const target = selectionForSide(global.servers.list(), side, layout.home.selection().server)
    // Nothing on this side is connected yet — Work while its first sandbox is
    // still being created or started. Leaving the route alone kept the other
    // side's session on screen, composer and all, under a sidebar that had
    // switched: the home screen is the honest destination, the same one the
    // no-project branch below settles on.
    if (!target) {
      navigate("/")
      return
    }
    const server = ServerConnection.key(target)
    if (layout.home.selection().server !== server) layout.home.setSelection({ server })

    // Back to the session this side was last on. A recorded session whose
    // server has since gone away (a removed sandbox), or that the server no
    // longer has (a reset sandbox, a deleted session), falls through to the
    // folder chain rather than navigating to a dead route.
    const last = layout.home.lastSession(side)
    const lastServer = last && global.servers.list().find((conn) => ServerConnection.key(conn) === last.server)
    if (last && lastServer && (await folder.sessionAlive(lastServer, last.sessionId))) {
      // Select the project that session lives in, not just its server. The
      // selection above carries a server only, and this branch returns without
      // ever choosing a folder — so switching sides restored the session and
      // its tabs while the sidebar sat on no project at all, with Projects
      // unhighlighted and Pinned and Recents empty beside an open session.
      // (The folder branch below already selects one, through enterFolder.)
      selectSessionProject(lastServer, last.sessionId)
      navigate(sessionHref(last.server, last.sessionId))
      return
    }

    // No history for this side: land on its open draft, or a new one. With
    // neither, the home screen is the only honest destination — that side has
    // nothing to open yet.
    //
    // Work resolves the sandbox's own project folder and Code its last-used
    // project, so switching sides lands on the same folder the strip will be
    // scoped to (defaultFolder, one level up the same chain).
    // Unless Work's own folder is a placeholder the app made up, which is
    // hidden everywhere else and would be a strange place to land: fall back
    // to a mounted folder, and to the home screen — where the prompt to mount
    // one lives — when the user has not mounted any yet.
    const ctx = global.ensureServerCtx(target)
    const folders = ctx.projects.list().map((project) => project.worktree)
    const directory = side === "work" && isPlaceholderSandbox(target) ? folders[0] : defaultFolder(side, ctx, folders)
    if (!directory) {
      navigate("/")
      return
    }
    await folder.enterFolder(server, directory)
  }

  // The project a session belongs to, as the sidebar reckons it: the folder of
  // the server's project list that owns the session's directory, which is not
  // always the directory itself — a session can sit in a subdirectory of one.
  // sessionAlive resolved it a moment ago, so the store already has it.
  const selectSessionProject = (conn: ServerConnection.Any, sessionId: string) => {
    const ctx = global.ensureServerCtx(conn)
    const directory = ctx.sync.session.get(sessionId)?.directory
    if (!directory) return
    const selection = sessionProjectSelection({
      server: ServerConnection.key(conn),
      directory,
      folders: ctx.projects.list().map((project) => project.worktree),
    })
    if (!selection) return
    layout.home.setSelection(selection)
    // Keep the side's last project pointing where it just landed, so a later
    // launch seeds the same folder this switch chose.
    ctx.projects.touch(selection.directory)
  }

  return {
    side,
    select(next: WorkspaceSide) {
      if (next === side()) return
      // Work with no sandbox at all is a dead end, so ask for one first and
      // only switch if the user goes through with it. Cancelling leaves the
      // side where it was, which is how the user stays on Code.
      if (next === "work" && !hasSandbox()) {
        // The simple dialog, not the full one from Settings: a user who has
        // never had a sandbox is being asked to make their first, and every
        // question but the image has an answer the app can give.
        void import("@/sandbox/dialog-add-default").then((module) => {
          // Switch off the dialog's own result, not off the sandbox list: the
          // list arrives on a separate IPC event and is still empty for a beat
          // after the create resolves, so checking it here left the user on
          // Code until they toggled the tabs by hand.
          void dialog.show(() => <module.DialogAddDefaultSandbox onCreated={() => void enter("work")} />)
        })
        return
      }
      void enter(next)
    },
    // Deleting the last sandbox leaves Work with nothing to show, and the
    // session on screen belonged to the server that just went away. Step back
    // to Code and navigate there, the same way selecting the tab would.
    removedServer(key: string) {
      if (side() !== "work") return
      if (!leavesWorkEmpty(sandboxes.state.data?.sandboxes ?? [], key)) return
      void enter("code")
    },
  }
}

// Reachable on Work while its only sandbox is still starting, has failed, or
// was stopped — a sandbox joins the server list only once it is ready — and
// after the last sandbox is removed. Code always has the local server, so it
// only shows here if every server is somehow gone.
export function WorkspaceEmpty(props: { side: WorkspaceSide }) {
  const language = useLanguage()
  const dialog = useDialog()
  const platform = usePlatform()
  const sandboxes = useSandboxes()
  const configured = () => sandboxes.state.data?.sandboxes ?? []
  const empty = () => workspaceEmptyState(props.side, sandboxes.state.data)

  return (
    <div class="flex flex-col items-start gap-2 px-1.5 py-3">
      <p class="text-12 text-v2-text-text-muted">{language.t(empty().message)}</p>
      <Show when={empty().failure}>
        {(failed) => (
          <>
            <p role="alert" class="text-12 text-v2-state-fg-danger">
              {failed().message}
            </p>
            <button
              type="button"
              class="text-12-medium text-v2-text-text-base underline"
              onClick={() =>
                platform.sandboxes?.start(failed().id).catch((error: unknown) =>
                  showToast({
                    variant: "error",
                    title: language.t("common.requestFailed"),
                    description: error instanceof Error ? error.message : String(error),
                  }),
                )
              }
            >
              {language.t("workspace.empty.failed.retry")}
            </button>
          </>
        )}
      </Show>
      <Show when={props.side === "work" && !configured().length}>
        <button
          type="button"
          class="text-12-medium text-v2-text-text-base underline"
          onClick={() => {
            // Same simple dialog the Work tab opens; this is the same user in
            // the same position, reaching it from the sidebar instead.
            void import("@/sandbox/dialog-add-default").then((module) =>
              dialog.show(() => <module.DialogAddDefaultSandbox />),
            )
          }}
        >
          {language.t("sandbox.server.add")}
        </button>
      </Show>
    </div>
  )
}

export function WorkspaceTabs(props: { class?: string }) {
  const language = useLanguage()
  const workspace = useWorkspaceSwitch()
  const available = useWorkAvailable()

  const label = (side: WorkspaceSide) => language.t(side === "code" ? "workspace.code" : "workspace.work")

  // No Work side — web, or a desktop profile that has turned Show Work off and
  // has never made a sandbox — leaves one side to pick, and a lone "Code" tab is
  // furniture.
  return (
    <Show when={available()}>
      <div
        data-component="workspace-tabs"
        role="tablist"
        class={`${props.class ?? ""} flex shrink-0 items-center gap-1 rounded-md bg-v2-background-bg-layer-02 p-0.5`}
      >
        <For each={WORKSPACE_SIDES}>
          {(side) => (
            <button
              type="button"
              role="tab"
              aria-selected={workspace.side() === side}
              data-side={side}
              data-selected={workspace.side() === side ? "" : undefined}
              class="flex-1 rounded-[5px] px-2 py-1 text-13-medium text-v2-text-text-muted data-[selected]:bg-v2-background-bg-layer-04 data-[selected]:text-v2-text-text-base"
              onClick={() => workspace.select(side)}
            >
              {label(side)}
            </button>
          )}
        </For>
      </div>
    </Show>
  )
}
