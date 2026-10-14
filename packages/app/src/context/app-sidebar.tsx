import { createContext, createMemo, createResource, useContext, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { Persist, persisted } from "@/utils/persist"

type AppSidebarState = {
  collapsed: () => boolean
  toggle: () => void
}

const AppSidebarContext = createContext<AppSidebarState>()

// Collapse state for the persistent sidebar (components/app-sidebar.tsx), shared
// with the titlebar's toggle button. Persisted globally rather than per window,
// so a collapsed sidebar stays collapsed on the next launch.
export function AppSidebarProvider(props: ParentProps) {
  const command = useCommand()
  const language = useLanguage()
  const [store, setStore, _, ready] = persisted(Persist.global("app-sidebar"), createStore({ collapsed: false }))
  // The stored value arrives asynchronously; reading it before then would render
  // the sidebar open for a frame and then yank it away.
  const [loaded] = createResource(
    () => ready.promise ?? Promise.resolve(),
    (promise) => promise.then(() => true),
    { initialValue: false },
  )
  const toggle = () => setStore("collapsed", (value) => !value)

  // The app menu's View → Toggle Sidebar dispatches this id, and only
  // LegacyLayout registered it, so the item was permanently greyed out in the
  // new layout. No keybind: mod+b belongs to the Home command here, unlike in
  // the legacy layout. Registered on the provider rather than on AppSidebar so
  // collapsing does not unregister the one command that undoes it.
  command.register("app-sidebar", () => [
    {
      id: "sidebar.toggle",
      title: language.t("command.sidebar.toggle"),
      category: language.t("command.category.view"),
      onSelect: toggle,
    },
  ])

  return (
    <AppSidebarContext.Provider
      value={{
        collapsed: createMemo(() => loaded() && store.collapsed),
        toggle,
      }}
    >
      {props.children}
    </AppSidebarContext.Provider>
  )
}

// Deliberately returns undefined outside a provider instead of throwing, unlike
// createSimpleContext. `useV2Titlebar()` is just `newLayoutDesigns()`, so the v2
// titlebar also renders inside the legacy shell (app.tsx still mounts
// LegacyServerLayout for /:dir routes) where this provider does not exist — and
// that shell has no sidebar to toggle anyway.
export function useAppSidebar() {
  return useContext(AppSidebarContext)
}
