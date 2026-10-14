import { expect, test, type Locator, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible, expectSessionTitle } from "../utils/waits"

// Deleting the session you are looking at used to leave the route pointing at
// it: the tab went, the screen stayed, and what it said was "This session
// cannot be found". It now lands on the row below the deleted one in the
// sidebar, wrapping from the bottom of the list back to the top.
//
// The fixture lists two sessions, newest first, so the rows read
// [target, source] and the two directions are one row apart.

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const rows = (page: Page) => sidebar(page).locator('[data-component="sidebar-session-row"]')
// The menu is a sibling of the row button, not a child — both sit in the
// wrapper that owns the hover state.
const rowMenu = (row: Locator) => row.locator("xpath=..").locator('[data-action="session-menu"]')
const dialog = (page: Page) => page.locator('[data-slot="dialog-content"]')
const tabs = (page: Page) => page.locator("[data-titlebar-tab-slot]")

// Hover first: the trigger is pointer-events-none until its row is hovered, and
// Playwright hit-tests before it moves the mouse, so a bare click never becomes
// actionable.
async function deleteRow(page: Page, row: Locator) {
  await row.hover()
  await rowMenu(row).click()
  await expect(rowMenu(row)).toHaveAttribute("aria-expanded", "true")
  await page.getByRole("menuitem", { name: /^Delete/ }).click()
  await expectAppVisible(dialog(page))
  await dialog(page).getByRole("button", { name: "Delete session" }).click()
  await expect(dialog(page)).toHaveCount(0)
}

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
  await expectAppVisible(rows(page).first())
}

test("lands on the row below when the open session is deleted", async ({ page }) => {
  await boot(page)

  await rows(page).first().click()
  await expectSessionTitle(page, fixture.expected.targetTitle)

  await deleteRow(page, rows(page).first())

  await expectSessionTitle(page, fixture.expected.sourceTitle)
  await expect.poll(() => new URL(page.url()).pathname).toContain(`/session/${fixture.sourceID}`)
  // The deleted session's tab goes with it, leaving only the one landed on.
  // Removing the tab and then navigating away re-added it from the route the
  // instant it had no tab, and it came back as an "Unknown Session" ghost —
  // titleless, because the removal took its remembered title too. The mock
  // still answers for a deleted session, so here the ghost keeps its title;
  // what gives it away either way is a tab that should not be in the strip.
  await expect(tabs(page)).toHaveCount(1)
  await expect(tabs(page).locator("a").first()).toHaveAttribute("href", new RegExp(`/session/${fixture.sourceID}$`))
})

// The bottom row has nothing below it, and stopping there is what left the
// route on a deleted session in the first place.
test("wraps to the top row when the bottom one is deleted", async ({ page }) => {
  await boot(page)

  await rows(page).nth(1).click()
  await expectSessionTitle(page, fixture.expected.sourceTitle)

  await deleteRow(page, rows(page).nth(1))

  await expectSessionTitle(page, fixture.expected.targetTitle)
  await expect.poll(() => new URL(page.url()).pathname).toContain(`/session/${fixture.targetID}`)
})

// Only the session on screen moves anyone. Deleting a row you are not in takes
// its tab and leaves you where you were.
test("stays put when the deleted session is not the one on screen", async ({ page }) => {
  await boot(page)

  await rows(page).nth(1).click()
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  const before = new URL(page.url()).pathname

  await deleteRow(page, rows(page).first())

  await expectSessionTitle(page, fixture.expected.sourceTitle)
  expect(new URL(page.url()).pathname).toBe(before)
})
