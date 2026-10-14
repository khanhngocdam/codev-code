import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible, expectSessionTitle } from "../utils/waits"

// The sidebar used to be an <aside> owned by the home screen, so opening a
// session left the window with no navigation but the tab strip. It is app chrome
// now, and it carries the recent sessions — which is only true if it survives
// the route change and if its rows actually open what they name.

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const recents = (page: Page) => sidebar(page).locator('[data-section="recents"]')
const rows = (page: Page) => recents(page).locator('[data-component="sidebar-session-row"]')
const newSession = (page: Page) => recents(page).locator('[data-action="sidebar-new-session"]')
const viewAll = (page: Page) => recents(page).locator('[data-action="sidebar-view-all"]')
const settings = (page: Page) => sidebar(page).getByRole("button", { name: "Settings" })

async function boot(page: Page) {
  await mockOpenCodeServer(page, {
    sessions: fixture.sessions,
    provider: fixture.provider,
    directory: fixture.directory,
    project: fixture.project,
    pageMessages,
  })
  await page.addInitScript((directory) => {
    localStorage.setItem(
      "codev.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: directory, expanded: true }] },
        lastProject: { local: directory },
      }),
    )
  }, fixture.directory)
  await page.goto("/")
  await expectAppVisible(sidebar(page))
  await expectAppVisible(viewAll(page))
}

test("stays on screen once a session is open", async ({ page }) => {
  await boot(page)

  await rows(page).first().click()
  await expectSessionTitle(page, fixture.expected.targetTitle)

  // The whole point of the move out of home.tsx: still mounted, still listing,
  // still offering the bottom nav, on a route that is not "/".
  await expect(sidebar(page)).toBeVisible()
  await expect(recents(page)).toBeVisible()
  await expect(settings(page)).toBeVisible()
  expect(new URL(page.url()).pathname).not.toBe("/")
})

test("lists recent sessions newest first", async ({ page }) => {
  await boot(page)

  // The fixture's target session was updated a second after the source one, so
  // ordering by last update — not by the order the server listed them — puts it
  // on top.
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toHaveAttribute("title", fixture.expected.targetTitle)
  await expect(rows(page).nth(1)).toHaveAttribute("title", fixture.expected.sourceTitle)
})

test("opens the session a row names, in a tab of its own", async ({ page }) => {
  await boot(page)

  // The second row, so a passing test cannot be one that opens whatever the
  // list happened to put first.
  await rows(page).nth(1).click()
  await expectSessionTitle(page, fixture.expected.sourceTitle)

  const tabs = page.locator('[data-slot="titlebar-tabs"] a')
  await expect(tabs).toHaveCount(1)
  await expect(tabs.first()).toHaveAttribute("href", new RegExp(`/session/${fixture.sourceID}$`))
})

test("marks the row whose session is already open", async ({ page }) => {
  await boot(page)

  await rows(page).nth(1).click()
  await expectSessionTitle(page, fixture.expected.sourceTitle)

  // data-selected is how a row says it already holds a tab; without it every row
  // looks the same once you are inside one of them. On the click that opened the
  // session, with no reload: the rows update in place rather than being rebuilt,
  // so the marker lands on the row you clicked and on no other.
  await expect(recents(page).locator('[data-component="sidebar-session-row"][data-selected]')).toHaveCount(1)
  await expect(rows(page).nth(1)).toHaveAttribute("data-selected", "")
})

test("View all leads back to the recents screen from inside a session", async ({ page }) => {
  await boot(page)

  await rows(page).first().click()
  await expectSessionTitle(page, fixture.expected.targetTitle)

  await viewAll(page).click()
  await expect.poll(() => new URL(page.url()).pathname).toBe("/")
  // The placeholder picks up the project name when one is selected, so match
  // the stem rather than the whole string.
  await expect(page.getByRole("textbox", { name: /Search sessions/ })).toBeVisible()
})

test("New session opens a draft without leaving the sidebar behind", async ({ page }) => {
  await boot(page)
  await expectAppVisible(newSession(page))

  await newSession(page).click()

  await expectAppVisible(page.getByRole("textbox", { name: "Prompt" }))
  await expect(sidebar(page)).toBeVisible()
})
