import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible, expectSessionTitle } from "../utils/waits"

// The titlebar's two buttons: the sidebar toggle that leads the row, and the
// Search button beside Home. The toggle hides the column outright rather than
// narrowing it to a rail, and it is the only way back, so its persistence
// matters as much as the toggling itself.

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const toggle = (page: Page) => page.locator('[data-action="titlebar-sidebar-toggle"]')
const search = (page: Page) => page.locator('[data-action="titlebar-search"]')
const searchInput = (page: Page) => page.getByRole("textbox", { name: /Search sessions/ })
const rows = (page: Page) => sidebar(page).locator('[data-component="sidebar-session-row"]')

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
  await expectAppVisible(toggle(page))
}

test("hides and restores the sidebar, tracking the pressed state", async ({ page }) => {
  await boot(page)
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true")

  await toggle(page).click()
  await expect(sidebar(page)).toHaveCount(0)
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false")

  // The toggle has to survive its own click: it is the only affordance that
  // brings the column back, and it lives in the titlebar precisely so that
  // collapsing cannot take it away.
  await toggle(page).click()
  await expectAppVisible(sidebar(page))
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true")
})

test("comes up collapsed after a reload", async ({ page }) => {
  await boot(page)

  await toggle(page).click()
  await expect(sidebar(page)).toHaveCount(0)

  await page.reload()
  await expectAppVisible(toggle(page))
  // Persisted globally rather than per window, so this is the state a relaunch
  // would land in too.
  await expect(sidebar(page)).toHaveCount(0)
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false")
})

test("stays collapsed across a route change", async ({ page }) => {
  await boot(page)
  await expectAppVisible(rows(page).first())

  await rows(page).first().click()
  await expectSessionTitle(page, fixture.expected.targetTitle)
  await toggle(page).click()
  await expect(sidebar(page)).toHaveCount(0)

  // Navigating used to be what re-mounted the sidebar; collapsing has to
  // outlive that or the column reappears the moment you open a session.
  await search(page).click()
  await expect.poll(() => new URL(page.url()).pathname).toBe("/")
  await expect(sidebar(page)).toHaveCount(0)
})

test("Search opens the recents list and focuses its field", async ({ page }) => {
  await boot(page)
  await expectAppVisible(rows(page).first())

  await rows(page).first().click()
  await expectSessionTitle(page, fixture.expected.targetTitle)

  await search(page).click()

  await expect.poll(() => new URL(page.url()).pathname).toBe("/")
  await expect(searchInput(page)).toBeFocused()
  // The param is a one-shot handoff, not a mode: leaving it in the URL would
  // re-focus the field on every later visit to "/", including the sidebar's
  // "View all".
  await expect.poll(() => new URL(page.url()).search).toBe("")
})

test("Search focuses the field when the recents list is already open", async ({ page }) => {
  await boot(page)
  await expectAppVisible(searchInput(page))
  await expect(searchInput(page)).not.toBeFocused()

  // Same route, so the effect has to fire on the param alone rather than on a
  // navigation.
  await search(page).click()

  await expect(searchInput(page)).toBeFocused()
  await expect.poll(() => new URL(page.url()).search).toBe("")
})
