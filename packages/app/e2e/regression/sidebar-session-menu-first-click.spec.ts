import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const rows = (page: Page) => sidebar(page).locator('[data-component="sidebar-session-row"]')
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
  // Let the initial burst of record rebuilds finish, so this measures the
  // steady state rather than boot churn.
  await expect(rows(page)).toHaveCount(fixture.sessions.length)
}

async function revealActions(page: Page) {
  await rows(page).first().hover()
  // The wrapper fades out of pointer-events:none; the button is "visible" to
  // Playwright at opacity 0, so the fade is the only honest signal.
  await expect(sidebar(page).locator('[data-slot="session-row-actions"]').first()).toHaveCSS("opacity", "1")
}

test("the row menu opens on the first click", async ({ page }) => {
  await boot(page)
  await revealActions(page)

  // Exactly one click. The records memo rebuilds its `{session, project}`
  // wrappers on unrelated recomputes, and while the list was keyed on those
  // references the row was torn down between pointerdown and mouseup — no
  // common ancestor survived for the browser to fire `click` on, so the first
  // click did nothing and only the second opened the menu.
  await sidebar(page).locator('[data-action="session-menu"]').first().click()
  await expect(content(page)).toHaveCount(1)
})

test("a record rebuild leaves the open menu and the row DOM alone", async ({ page }) => {
  await boot(page)
  await revealActions(page)
  await sidebar(page).locator('[data-action="session-menu"]').first().click()
  await expectAppVisible(content(page))

  const row = await rows(page).first().elementHandle()

  // Force the rebuild the sidebar used to be destroyed by. Refetching the
  // session index re-runs the records memo and hands `<For>` a fresh set of
  // record objects; keyed by id, the rows have to survive it.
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
