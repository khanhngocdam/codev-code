import { describe, expect, test } from "bun:test"
import type { ServerConnection } from "@/context/server"
import type { Tab } from "@/context/tabs"
import { launchLanding } from "@/pages/launch-new-session"

const server = "local" as ServerConnection.Key
const sessionTab = (sessionId: string): Tab => ({ type: "session", server, sessionId }) as Tab
const draftTab = (): Tab => ({ type: "draft", server, id: "draft_1" }) as Tab
const last = { server, sessionId: "ses_last" }
const alive = () => Promise.resolve(true)
const dead = () => Promise.resolve(false)

describe("launchLanding", () => {
  // The complaint: every launch opened a New session tab, even with work open.
  test("resumes the last session when something is open", async () => {
    expect(await launchLanding({ open: [sessionTab("ses_other")], last, alive })).toEqual({
      type: "session",
      server,
      sessionId: "ses_last",
    })
  })

  // A leftover draft counts as open, so the window resumes rather than landing
  // on the draft — which would look exactly like the old behaviour.
  test("resumes past a leftover draft", async () => {
    const draft = draftTab()
    expect(await launchLanding({ open: [draft], draft, last, alive })).toEqual({
      type: "session",
      server,
      sessionId: "ses_last",
    })
  })

  // A recorded session the server no longer has must not become a dead route.
  test("falls back to an open session tab when the history is unusable", async () => {
    const tab = sessionTab("ses_other")
    expect(await launchLanding({ open: [draftTab(), tab], last, alive: dead })).toEqual({ type: "tab", tab })
  })

  test("falls back to an open tab when there is no history at all", async () => {
    const tab = sessionTab("ses_other")
    expect(await launchLanding({ open: [tab], alive: dead })).toEqual({ type: "tab", tab })
  })

  // Nothing open is the one case a new session is still right for.
  test("opens a new session when nothing is open", async () => {
    expect(await launchLanding({ open: [], last, alive })).toEqual({ type: "new" })
  })

  test("reuses a persisted draft rather than stacking another", async () => {
    const draft = draftTab()
    expect(await launchLanding({ open: [], draft, alive: dead })).toEqual({ type: "tab", tab: draft })
  })

  // A window that will not resume must not wait on the server.
  test("does not ask the server when nothing is open", async () => {
    let asked = false
    await launchLanding({
      open: [],
      last,
      alive: () => {
        asked = true
        return Promise.resolve(true)
      },
    })
    expect(asked).toBe(false)
  })
})
