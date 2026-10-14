import type { Session } from "@opencode-ai/sdk/v2/client"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { A } from "@solidjs/router"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { fitsRecentsRow, HOME_NAV_ROW_GAP, HOME_NAV_ROW_PITCH, recentsRowCapacity } from "@/components/app-sidebar-rows"
import { useServerManagementController } from "@/components/dialog-select-server"
import { PINNED_VISIBLE_ROWS } from "@/components/pinned-sessions-list"
import { DialogDeleteSession, SessionActionsMenu } from "@/components/session-actions-menu"
import { DialogServerV2 } from "@/components/settings-v2/dialog-server-v2"
import { useSettingsCommand } from "@/components/settings-dialog"
import { ChannelIndicator } from "@/components/titlebar"
import { useAppSidebar } from "@/context/app-sidebar"
import { useGlobal } from "@/context/global"
import { serversForSide } from "@/workspace/side"
import { useWorkspaceSide, WorkspaceEmpty, WorkspaceTabs } from "@/workspace/tabs"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { sessionHasOpenTab, useTabs } from "@/context/tabs"
import { createHomeModel, isBackgroundOpen, type HomeSessionRecord } from "@/pages/home-model"
import { AccountNav } from "@/components/account-nav"
import { SkillHubNav } from "@/components/skill-hub-nav"
// The project rows and server rows still live in home.tsx, where upstream
// keeps them — this file composes them into a persistent column and adds the
// Recents section. Only the `export` keywords there are ours.
import {
  HOME_PROJECT_NAV_LABEL,
  HOME_PROJECT_NAV_ROW,
  HomeProjectEmpty,
  HomeProjectList,
  HomeServerRow,
} from "@/pages/home"
import { SandboxMountPrompt } from "@/sandbox/mount-prompt"
import { useSandboxMountDialog } from "@/sandbox/mount-dialog"
import { isPlaceholderSandbox } from "@/sandbox/projects"
import { SidebarSection } from "@/components/sidebar-section"
import { createInlineEditorController } from "@/pages/layout/inline-editor"
import { SessionTabAvatar } from "@/pages/layout/session-tab-avatar"
import { Persist, persisted } from "@/utils/persist"
import { requestSessionShare } from "@/utils/session-share-request"
import { sessionTitle } from "@/utils/session-title"

// The persistent left sidebar. It used to be an <aside> inside the home page,
// so it disappeared as soon as a session was opened; it now lives in the new
// layout shell (packages/app/src/pages/layout-new.tsx) and stays on screen for
// every route. Sections top to bottom: Projects, Recents (New row, a list sized
// to the free height, and a pinned View all), then Settings/Help anchored to the
// bottom.

const CHANNEL = import.meta.env.VITE_CODEV_CHANNEL

export function AppSidebar(props: { class?: string; debugTools?: { visible: boolean; toggle: () => void } }) {
  const language = useLanguage()
  const platform = usePlatform()
  const global = useGlobal()
  const dialog = useDialog()
  const model = createHomeModel()
  const sidebar = useAppSidebar()
  const openSettings = useSettingsCommand()
  const controller = useServerManagementController({ navigateOnAdd: false })
  const [_state, setState, _, ready] = persisted(
    Persist.global("home.servers", ["home.servers.v1"]),
    createStore({ collapsed: {} as Record<string, boolean> }),
  )
  const [state] = createResource(
    () => ready.promise ?? Promise.resolve(),
    (p) => p.then(() => _state),
    { initialValue: _state },
  )
  // One record for every collapsible section, keyed by SidebarSection `name`, so
  // the pinned-sessions section lands here without a second stored key. Sections
  // default to open: an absent entry is an expanded section.
  const [sections, setSections] = persisted(
    Persist.global("sidebar.sections"),
    createStore({ collapsed: {} as Record<string, boolean> }),
  )
  // Fork: Code shows every non-sandbox server, Work shows the sandboxes. The
  // sections below are unchanged; they just read this instead of the full list.
  const side = useWorkspaceSide()
  const sideServers = createMemo(() => serversForSide(global.servers.list(), side()))
  const openMounts = useSandboxMountDialog()

  // Collapsed hides the column outright rather than narrowing it to a rail, so
  // the content pane takes the full width. The titlebar toggle is the way back.
  return (
    <Show when={!sidebar?.collapsed()}>
      <aside
        data-component="app-sidebar"
        class={`${props.class ?? ""} w-[280px] min-h-0 min-w-0 shrink-0 flex-col gap-4 overflow-hidden px-3 pb-4 pt-6`}
        aria-label={language.t("home.projects")}
      >
        {/* Fork: the Code/Work split. Everything below is unchanged — it just
            sees the servers of the selected side. */}
        <WorkspaceTabs />
        <div class="flex h-7 min-w-0 shrink-0 items-center justify-between pl-1.5">
          <div class="text-v2-text-text-muted [font-weight:530]">{language.t("home.projects")}</div>
          <Show
            when={sideServers().length === 1 && !(model.projects().length === 0 && model.recentlyClosed().length > 0)}
          >
            {/* Fork: on Work this mounts a host folder into the sandbox — the
                same dialog as the server row's Mount project item. The Code
                behavior (a picker over the server's own filesystem) would
                browse the guest here, which is not how folders reach a
                sandbox. */}
            <TooltipV2
              placement="bottom"
              value={language.t(side() === "work" ? "sandbox.server.mounts" : "home.project.add")}
            >
              <IconButtonV2
                data-action={side() === "work" ? "work-mount-project" : "home-add-project"}
                variant="ghost-muted"
                size="large"
                class={`titlebar-icon [&_[data-slot=icon-svg]]:text-v2-icon-icon-muted${
                  // Fork: icon-button-v2.css sets cursor: default on every icon
                  // button, and Tailwind utilities sit in @layer utilities, so
                  // the unlayered component rule wins without the important
                  // modifier. `enabled:` leaves the disabled state on the
                  // not-allowed cursor the variant already gives it. Work only:
                  // this is the button that mounts a folder into the sandbox,
                  // and Code's Add project is upstream's, untouched.
                  side() === "work" ? " enabled:cursor-pointer!" : ""
                }`}
                icon={<IconV2 name="folder-add-left" />}
                disabled={global.servers.health[ServerConnection.key(sideServers()[0]!)]?.healthy === false}
                onClick={() => {
                  const conn = sideServers()[0]!
                  if (side() === "work") {
                    openMounts(conn)
                    return
                  }
                  model.chooseProject(conn)
                }}
                aria-label={language.t(side() === "work" ? "sandbox.server.mounts" : "home.project.add")}
              />
            </TooltipV2>
          </Show>
        </div>
        <ScrollView data-slot="home-projects-scroll" class="min-h-0 min-w-0 shrink">
          {/* Fork: a side can be empty — Work while its only sandbox is still
              starting, or after the last one was removed. Every branch below
              indexes servers[0], so the empty case has to be caught first. */}
          <Show when={sideServers().length > 0} fallback={<WorkspaceEmpty side={side()} />}>
            <Show
              when={sideServers().length > 1}
              fallback={
                <Show
                  when={model.projects().length > 0}
                  fallback={
                    // Fork: a sandbox whose only folder is a placeholder has
                    // nothing to list, and nothing upstream's picker could add —
                    // that picker browses the guest. Ask for a mount instead.
                    <Show
                      when={isPlaceholderSandbox(sideServers()[0]!)}
                      fallback={
                        <HomeProjectEmpty
                          server={sideServers()[0]!}
                          recentlyClosed={model.recentlyClosed()}
                          homedir={model.homedir()}
                          chooseProject={model.chooseProject}
                          openRecentProject={(conn, directory) => model.addProjects(conn, [directory])}
                          language={language}
                        />
                      }
                    >
                      <SandboxMountPrompt server={sideServers()[0]!} />
                    </Show>
                  }
                >
                  <HomeProjectList
                    server={sideServers()[0]!}
                    projects={model.projects()}
                    selected={model.selection()}
                    selectProject={model.selectProject}
                    openNewSession={model.openProjectNewSession}
                    editProject={model.editProject}
                    closeProject={model.closeProject}
                    clearNotifications={model.clearNotifications}
                    unseenCount={model.unseenCount}
                    language={language}
                  />
                </Show>
              }
            >
              <div class="flex min-w-0 flex-col gap-4">
                <For each={sideServers()}>
                  {(item) => {
                    const key = ServerConnection.key(item)
                    const healthy = () => !!global.servers.health[key]?.healthy
                    const serverCtx = global.ensureServerCtx(item)
                    const projects = () => serverCtx.projects.list()
                    const hasProjects = () => projects().length > 0
                    const collapsed = () => !!state().collapsed[key]
                    return (
                      <div class="flex min-w-0 flex-col gap-1">
                        <HomeServerRow
                          server={item}
                          selected={model.selection().server === key && !model.selection().directory}
                          collapsed={collapsed()}
                          health={global.servers.health[key]}
                          controller={controller}
                          focusServer={model.focusServer}
                          chooseProject={model.chooseProject}
                          openEdit={(server) => dialog.show(() => <DialogServerV2 mode="edit" server={server} />)}
                          toggleCollapsed={() => setState("collapsed", key, !state().collapsed[key])}
                          language={language}
                        />
                        <Show when={healthy() && hasProjects() && !collapsed()}>
                          <div class="mx-3 h-px bg-v2-border-border-base" />
                          <HomeProjectList
                            server={item}
                            projects={projects()}
                            selected={model.selection()}
                            selectProject={model.selectProject}
                            openNewSession={model.openProjectNewSession}
                            editProject={model.editProject}
                            closeProject={model.closeProject}
                            clearNotifications={model.clearNotifications}
                            unseenCount={model.unseenCount}
                            language={language}
                          />
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </ScrollView>

        <SidebarPinned
          records={model.pinnedRecords()}
          server={model.selection().server}
          openSession={model.openSession}
          model={model}
          open={!sections.collapsed.pinned}
          onOpenChange={(open) => setSections("collapsed", "pinned", !open)}
        />

        <SidebarRecents
          records={model.recentRecords()}
          server={model.selection().server}
          loading={model.sessionLoad.isLoading}
          canCreate={!!model.newSessionProject()}
          openNewSession={model.openNewSession}
          openSession={model.openSession}
          model={model}
          open={!sections.collapsed.recents}
          onOpenChange={(open) => setSections("collapsed", "recents", !open)}
        />

        {/* An expanded section is the flexible child that holds this down. When
            every section is collapsed nothing grows, so the auto margin takes
            over and the slack opens below the last section instead of pushing
            it — and Skill Hub/Settings/Account — to the bottom of the column.
            The Settings row is a fork-only copy of HomeUtilityNav's (which the
            legacy mounts keep using): Help moved into the account menu, and
            gating it out of HomeUtilityNav would be a bigger upstream edit
            than not calling it. */}
        <div class="mt-auto flex min-w-0 shrink-0 flex-col gap-1">
          <div class="min-w-0 flex-col gap-1 pr-3 flex">
            <SkillHubNav />
            <button
              type="button"
              class={`${HOME_PROJECT_NAV_ROW} text-v2-text-text-faint [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted`}
              onClick={openSettings}
            >
              <IconV2 name="settings-gear" size="small" />
              <span class={HOME_PROJECT_NAV_LABEL}>{language.t("sidebar.settings")}</span>
            </button>
            <AccountNav />
          </div>
        </div>

        {/* The DEV / BETA badge, moved out of the titlebar so Home can lead it.
          The condition mirrors ChannelIndicator's own — kept here rather than
          wrapping unconditionally so prod, where it renders nothing, does not
          leave the column's gap-4 behind as dead space. */}
        <Show when={CHANNEL === "dev" || CHANNEL === "beta"}>
          <div class="flex shrink-0 pl-1.5">
            <ChannelIndicator debugTools={props.debugTools} />
          </div>
        </Show>
      </aside>
    </Show>
  )
}

// The same SidebarSection Recents uses, so it folds, persists and reads
// identically — the only difference is that it does not grow. Pinned is sized to
// its rows up to PINNED_VISIBLE_ROWS and scrolls past that, which is what stops
// a long pin list from squeezing Recents out of the column. The header is always
// rendered, even with nothing pinned, so the feature is visible before it is
// used; the body is simply empty until then.
function SidebarPinned(props: {
  records: HomeSessionRecord[]
  server: ServerConnection.Key
  openSession: (session: Session, options?: { background?: boolean }) => void
  model: ReturnType<typeof createHomeModel>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const language = useLanguage()
  const editor = createInlineEditorController()

  return (
    <SidebarSection
      name="pinned"
      label={language.t("sidebar.pinned")}
      grow={false}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      {/* Nothing under the header until something is pinned. The header itself
          still renders, so the section is discoverable without spending a row
          on telling you it is empty. */}
      <Show when={props.records.length > 0}>
        <ScrollView
          data-slot="sidebar-pinned-list"
          class="min-h-0 min-w-0 shrink-0"
          style={{ "max-height": `${PINNED_VISIBLE_ROWS * HOME_NAV_ROW_PITCH - HOME_NAV_ROW_GAP}px` }}
        >
          <div class="flex min-w-0 flex-col gap-1">
            {/* Iterated by session id for the same reason Recents is, below: the
                records memo rebuilds its wrappers on unrelated recomputes and
                `<For>` keys on reference, which tore rows down mid-click. */}
            <For each={props.records.map((record) => record.session.id)}>
              {(id) => {
                const record = createMemo(() => props.records.find((item) => item.session.id === id))
                return (
                  <Show when={record()}>
                    <SidebarSessionRow
                      record={record()!}
                      server={props.server}
                      openSession={props.openSession}
                      model={props.model}
                      editor={editor}
                    />
                  </Show>
                )
              }}
            </For>
          </div>
        </ScrollView>
      </Show>
    </SidebarSection>
  )
}

// Fills the space between Pinned and the bottom Settings/Help while open. The
// row list renders only as many sessions as measure into the free height so
// "View all" — which sits outside the flexible area — is always reachable
// without scrolling, at any window height.
function SidebarRecents(props: {
  records: HomeSessionRecord[]
  server: ServerConnection.Key
  loading: boolean
  canCreate: boolean
  openNewSession: () => void
  openSession: (session: Session, options?: { background?: boolean }) => void
  model: ReturnType<typeof createHomeModel>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const language = useLanguage()
  const [listHeight, setListHeight] = createSignal(0)
  const [list, setList] = createSignal<HTMLDivElement>()
  // One controller for the whole list — it holds a single active editor, which
  // is what we want: renaming a second row closes the first.
  const editor = createInlineEditorController()
  createResizeObserver(
    () => list() ?? [],
    (rect) => setListHeight(rect.height),
  )
  const visible = createMemo(() => props.records.slice(0, recentsRowCapacity(listHeight())))

  return (
    <SidebarSection
      name="recents"
      label={language.t("sidebar.recents")}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <Show when={props.canCreate}>
        <button
          type="button"
          data-action="sidebar-new-session"
          class={`${HOME_PROJECT_NAV_ROW} shrink-0 [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted`}
          onClick={() => props.openNewSession()}
        >
          <IconV2 name="edit" size="small" />
          <span class={HOME_PROJECT_NAV_LABEL}>{language.t("sidebar.recents.new")}</span>
        </button>
      </Show>
      <div
        ref={setList}
        data-slot="sidebar-recents-list"
        class="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-hidden"
      >
        {/* Iterated by session id, not by record. `createHomeModel`'s records
            memo rebuilds every `{session, project}` wrapper whenever anything
            it reads changes — the projects memo alone hands back a fresh array
            on a pointerdown — and `<For>` keys on reference, so passing records
            straight in tore down and rebuilt every row on those recomputes.
            That destroyed the ⋮ trigger between pointerdown and mouseup, so the
            browser had no common ancestor to fire `click` on and the menu
            silently ate the gesture. Ids compare by value, so the rows now
            survive a rebuild and take the new record reactively. */}
        <For each={visible().map((record) => record.session.id)}>
          {(id) => {
            const record = createMemo(() => props.records.find((item) => item.session.id === id))
            return (
              <Show when={record()}>
                <SidebarSessionRow
                  record={record()!}
                  server={props.server}
                  openSession={props.openSession}
                  model={props.model}
                  editor={editor}
                />
              </Show>
            )
          }}
        </For>
        <Show when={!props.loading && props.records.length > 0 && fitsRecentsRow(listHeight())}>
          <A
            href="/"
            data-action="sidebar-view-all"
            class={`${HOME_PROJECT_NAV_ROW} shrink-0 [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted`}
          >
            {/* No chevron-right in the sprite; the existing rotation trick points it right. */}
            <IconV2 name="chevron-down" size="small" style={{ transform: "rotate(-90deg)" }} />
            <span class={HOME_PROJECT_NAV_LABEL}>{language.t("sidebar.recents.viewAll")}</span>
          </A>
        </Show>
      </div>
    </SidebarSection>
  )
}

function SidebarSessionRow(props: {
  record: HomeSessionRecord
  server: ServerConnection.Key
  openSession: (session: Session, options?: { background?: boolean }) => void
  model: ReturnType<typeof createHomeModel>
  editor: ReturnType<typeof createInlineEditorController>
}) {
  const tabs = useTabs()
  const dialog = useDialog()
  const language = useLanguage()
  const [menuOpen, setMenuOpen] = createSignal(false)
  const title = createMemo(() => sessionTitle(props.record.session.title) || props.record.session.id)
  const open = createMemo(() => sessionHasOpenTab(tabs.store, props.server, props.record.session))
  const editorId = () => `session:${props.record.session.id}`
  const editing = () => props.editor.editorOpen(editorId())

  const avatar = (
    <SessionTabAvatar
      project={props.record.project}
      directory={props.record.session.directory}
      sessionId={props.record.session.id}
      server={props.server}
      revealProjectOnHover={false}
    />
  )

  return (
    <div class="group/session relative flex min-w-0 shrink-0 items-center">
      <Show
        when={editing()}
        fallback={
          <button
            type="button"
            data-component="sidebar-session-row"
            class={`${HOME_PROJECT_NAV_ROW} min-w-0 flex-1 pr-8`}
            data-selected={open() ? "" : undefined}
            title={title()}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault()
            }}
            onClick={(event) => props.openSession(props.record.session, { background: isBackgroundOpen(event) })}
            onAuxClick={(event) => {
              if (!isBackgroundOpen(event)) return
              event.preventDefault()
              props.openSession(props.record.session, { background: true })
            }}
          >
            {avatar}
            <span class={HOME_PROJECT_NAV_LABEL}>{title()}</span>
          </button>
        }
      >
        {/* Not a <button> while editing: an input inside one is invalid markup
            and every keystroke would fall through to opening the session. */}
        <div class={`${HOME_PROJECT_NAV_ROW} min-w-0 flex-1 pr-8`} data-selected={open() ? "" : undefined}>
          {avatar}
          <props.editor.InlineEditor
            id={editorId()}
            value={title}
            onSave={(next) => void props.model.renameSession(props.record.session, next)}
            class={HOME_PROJECT_NAV_LABEL}
            displayClass={HOME_PROJECT_NAV_LABEL}
          />
        </div>
      </Show>

      <div
        data-slot="session-row-actions"
        class="absolute right-1 top-1/2 flex -translate-y-1/2 items-center transition-opacity"
        classList={{
          "opacity-100": menuOpen(),
          "opacity-0 pointer-events-none": !menuOpen(),
          "group-hover/session:opacity-100 group-hover/session:pointer-events-auto": true,
          "group-focus-within/session:opacity-100 group-focus-within/session:pointer-events-auto": true,
        }}
      >
        <SessionActionsMenu
          open={menuOpen()}
          onOpenChange={setMenuOpen}
          size="small"
          vertical
          dataAction="session-menu"
          shareEnabled={props.model.shareEnabled(props.record.session)}
          pinned={props.model.isPinned(props.record.session)}
          onPin={() => props.model.togglePin(props.record.session)}
          onRename={() => props.editor.openEditor(editorId(), title())}
          onShare={() => {
            props.openSession(props.record.session)
            requestSessionShare(props.record.session.id)
          }}
          onArchive={() => void props.model.archiveSession(props.record.session)}
          onDelete={() =>
            dialog.show(() => (
              <DialogDeleteSession
                title={sessionTitle(props.record.session.title) ?? language.t("command.session.new")}
                onConfirm={() => props.model.deleteSession(props.record.session)}
              />
            ))
          }
        />
      </div>
    </div>
  )
}
