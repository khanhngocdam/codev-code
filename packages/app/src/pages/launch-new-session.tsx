import { createEffect } from "solid-js"
import { useLocation, useNavigate } from "@solidjs/router"
import { useGlobal } from "@/context/global"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useTabs, type Tab } from "@/context/tabs"
import { createHomeModel } from "@/pages/home-model"
import { sessionHref } from "@/utils/session-route"
import { tabsForSide } from "@/workspace/side"
import { useWorkspaceFolder, useWorkspaceSide } from "@/workspace/tabs"

// Once per app boot, land where the window left off — the session this side was
// last in — and only on a new session when there is nothing open to go back to.
//
// Desktop only, on purpose. In the browser there is no event that means
// "launch" as distinct from "navigate to /", so redirecting would make the
// recents screen unreachable by URL and would fight the sidebar's "View all"
// link, which points at "/". Dropping the platform check below turns it on for
// the browser too, at that cost.
let launched = false

export function LaunchNewSession() {
  const platform = usePlatform()
  const tabs = useTabs()
  const location = useLocation()
  const model = createHomeModel()
  const layout = useLayout()
  const global = useGlobal()
  const navigate = useNavigate()
  const side = useWorkspaceSide()
  const folder = useWorkspaceFolder()
  // Where the window came up. Tabs and projects both load asynchronously, so
  // the redirect cannot happen synchronously at boot; this pins the decision to
  // the screen the app started on.
  const initial = location.pathname

  createEffect(() => {
    if (launched) return
    if (platform.platform !== "desktop") return
    // The moment navigation happens under us the boot window is over. Without
    // this the redirect would still be armed and would fire on the next visit
    // to "/", hijacking the sidebar's "View all".
    if (location.pathname !== initial) {
      launched = true
      return
    }
    if (!tabs.ready()) return
    if (!model.newSessionProject()) return

    launched = true
    void land()
  })

  // Read per side, so Code and Work each come up where they were left rather
  // than one deciding for the other.
  async function land() {
    const current = side()
    const last = layout.home.lastSession(current)
    const server = last && global.servers.list().find((conn) => ServerConnection.key(conn) === last.server)
    const target = await launchLanding({
      open: tabsForSide(tabs.store, current),
      draft: tabs.store.find((tab) => tab.type === "draft"),
      last,
      // Only asked when something is open and history points somewhere, so a
      // window that will land on a new session never waits on the server.
      alive: () => (last && server ? folder.sessionAlive(server, last.sessionId) : Promise.resolve(false)),
    })
    if (target.type === "session") {
      navigate(sessionHref(target.server, target.sessionId))
      return
    }
    if (target.type === "tab") {
      tabs.select(target.tab)
      return
    }
    model.openNewSession()
  }

  return null
}

// Where a launching window lands. Pure and separate from the effect above for
// the same reason workspace/side.ts's folderEntry is: this runs on desktop only
// (see the platform check), so the web e2e harness cannot drive it, and the
// decision chain is the part worth pinning down.
//
// A window with anything open is resuming, not starting: it goes to the session
// this side was last in, and only falls back to a tab that is already there when
// that history is unusable — a recorded session whose server has gone away, or
// one the server no longer has. A new session is for a window with nothing open,
// which is what it always used to do regardless.
export async function launchLanding(input: {
  open: Tab[]
  draft?: Tab
  last?: { server: ServerConnection.Key; sessionId: string }
  // Whether the server still has the recorded session. A function so a window
  // that is not resuming never pays for the call.
  alive: () => Promise<boolean>
}) {
  if (input.open.length) {
    if (input.last && (await input.alive()))
      return { type: "session" as const, server: input.last.server, sessionId: input.last.sessionId }
    // Prefer a real session over a leftover draft: landing on the draft would
    // look the same as the new session this change exists to stop opening.
    const tab = input.open.find((item) => item.type === "session") ?? input.open[0]
    if (tab) return { type: "tab" as const, tab }
  }
  // Draft tabs persist and are only cleared on promote/close, so reuse one
  // rather than stacking up an empty draft on every launch.
  if (input.draft) return { type: "tab" as const, tab: input.draft }
  return { type: "new" as const }
}
