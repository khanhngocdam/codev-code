import { createEffect, Suspense, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate } from "@solidjs/router"
import { AppSidebar } from "@/components/app-sidebar"
import { DebugBar } from "@/components/debug-bar"
import { Titlebar, type TitlebarUpdate } from "@/components/titlebar"
import { UpdatePrompt } from "@/components/dialog-update"
import { AppSidebarProvider } from "@/context/app-sidebar"
import { PinnedSessionsProvider } from "@/context/pinned-sessions"
import { usePlatform } from "@/context/platform"
import { LaunchNewSession } from "@/pages/launch-new-session"
import { setV2Toast, ToastRegion } from "@/utils/toast"

export default function NewLayout(props: ParentProps) {
  return (
    // Wraps the titlebar too: its collapse toggle and the sidebar itself share
    // this state.
    <AppSidebarProvider>
      {/* Above the shell, not inside it: the sidebar, the View all list and the
          session header all read pinned state, and this is the nearest point
          that covers all three. */}
      <PinnedSessionsProvider>
        <NewLayoutShell>{props.children}</NewLayoutShell>
      </PinnedSessionsProvider>
    </AppSidebarProvider>
  )
}

function NewLayoutShell(props: ParentProps) {
  const platform = usePlatform()
  const [state, setState] = createStore({ debugTools: true })

  createEffect(() => setV2Toast(true))

  const update: TitlebarUpdate = {
    version: () => {
      const state = platform.updater?.state()
      if (state?.status !== "ready") return
      return state.version
    },
    installing: () => platform.updater?.state().status === "installing",
    install: () => void platform.updater?.install(),
  }

  return (
    <div
      class="relative bg-v2-background-bg-deep flex-1 min-h-0 min-w-0 flex flex-col select-none [&_input]:select-text [&_textarea]:select-text [&_[contenteditable]]:select-text"
      style={{
        "padding-top": "env(safe-area-inset-top, 0px)",
        "padding-bottom": "env(safe-area-inset-bottom, 0px)",
      }}
    >
      <Titlebar
        update={update}
        debugTools={
          import.meta.env.DEV
            ? { visible: state.debugTools, toggle: () => setState("debugTools", (value) => !value) }
            : undefined
        }
      />
      {/* The sidebar is app chrome, not part of any route, so it stays mounted
          across navigations. It is hidden below lg, where the home screen keeps
          its stacked arrangement instead. */}
      <LaunchNewSession />
      {/* Renders nothing: it watches the updater and opens the update dialog
          the first time a check finds one. */}
      <UpdatePrompt />
      <div class="flex-1 min-h-0 min-w-0 flex flex-row">
        <AppSidebar
          class="hidden lg:flex"
          debugTools={
            import.meta.env.DEV
              ? { visible: state.debugTools, toggle: () => setState("debugTools", (value) => !value) }
              : undefined
          }
        />
        <main class="flex-1 min-h-0 min-w-0 overflow-x-hidden flex flex-col items-start contain-strict">
          <Suspense>{props.children}</Suspense>
        </main>
      </div>
      {import.meta.env.DEV && state.debugTools && <DebugBar inline />}
      <ToastRegion v2 />
    </div>
  )
}
