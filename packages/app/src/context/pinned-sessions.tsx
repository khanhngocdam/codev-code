import { createContext, useContext, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import { togglePinnedIDs } from "@/components/pinned-sessions-list"
import type { ServerConnection } from "@/context/server"
import { Persist, persisted } from "@/utils/persist"

type PinnedSessionsState = {
  ids: (server: ServerConnection.Key) => string[]
  isPinned: (server: ServerConnection.Key, sessionID: string) => boolean
  toggle: (server: ServerConnection.Key, sessionID: string) => void
  remove: (server: ServerConnection.Key, sessionID: string) => void
}

const PinnedSessionsContext = createContext<PinnedSessionsState>()

const EMPTY: string[] = []

// Which sessions are pinned, per server. This is context rather than state
// inside createHomeModel because the sidebar and the home screen each hold
// their own model: two `persisted` stores over one key write the same storage
// but do not share memory, so pinning in the sidebar would not reach the View
// all list until a reload. Same reason the project selection lives in
// useLayout() (see the note atop pages/home-model.tsx).
//
// Keyed by server: session ids are only unique within a server, so a pin made
// against one must not follow the id onto another.
export function PinnedSessionsProvider(props: ParentProps) {
  const [store, setStore] = persisted(
    Persist.global("sidebar.pinned"),
    createStore({ sessions: {} as Record<string, string[]> }),
  )

  return (
    <PinnedSessionsContext.Provider
      value={{
        ids: (server) => store.sessions[server] ?? EMPTY,
        isPinned: (server, sessionID) => (store.sessions[server] ?? EMPTY).includes(sessionID),
        toggle: (server, sessionID) => setStore("sessions", server, (ids) => togglePinnedIDs(ids ?? EMPTY, sessionID)),
        remove: (server, sessionID) =>
          setStore("sessions", server, (ids) => (ids ?? EMPTY).filter((item) => item !== sessionID)),
      }}
    >
      {props.children}
    </PinnedSessionsContext.Provider>
  )
}

// Returns undefined outside a provider rather than throwing, matching
// useAppSidebar(). Callers treat that as "nothing is pinned", which keeps the
// legacy shell — where this provider is not mounted — rendering a plain
// chronological list instead of crashing.
export function usePinnedSessions() {
  return useContext(PinnedSessionsContext)
}
