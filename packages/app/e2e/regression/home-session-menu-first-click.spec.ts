import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

// The "View all" screen — the same session rows as the sidebar, grouped by day,
// rendered by home.tsx rather than app-sidebar.tsx. It carried the same
// first-click defect for the same reason: reference-keyed lists over objects
// that get rebuilt on unrelated recomputes.
const main = (page: Page) => page.locator("main")
const rows = (page: Page) => main(page).locator('[data-component="home-session-row"]')
const content = (page: Page) => page.locator('[data-component="menu-v2-content"]')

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
  await expectAppVisible(rows(page).first())
  await expect(rows(page)).toHaveCount(fixture.sessions.length)
}

async function revealActions(page: Page) {
  await rows(page).first().hover()
  await expect(main(page).locator('[data-action="session-menu"]').first()).toBeVisible()
}

test("the View all row menu opens on the first click", async ({ page }) => {
  await boot(page)
  await revealActions(page)

  await main(page).locator('[data-action="session-menu"]').first().click()
  await expect(content(page)).toHaveCount(1)
})

test("a record rebuild leaves the View all rows and their groups alone", async ({ page }) => {
  await boot(page)
  await revealActions(page)
  await main(page).locator('[data-action="session-menu"]').first().click()
  await expectAppVisible(content(page))

  const row = await rows(page).first().elementHandle()

  // Re-runs the records memo, which hands both the group list and the row list
  // a fresh set of objects. Keyed by id, neither level may rebuild.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await page.waitForTimeout(600)

  await expect(content(page)).toHaveCount(1)
  expect(
    await rows(page)
      .first()
      .evaluate((el, previous) => el === previous, row),
  ).toBe(true)
})
