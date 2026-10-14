import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@opencode-ai/core/util/encode"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const content = (page: Page) => page.locator('[data-component="menu-v2-content"]')
const items = (page: Page) => content(page).locator('[data-component="menu-v2-item"]')
const label = (page: Page, name: string) =>
  items(page).filter({ hasText: name }).locator('[data-slot="menu-v2-item-content"]')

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
}

// Retried, because the sidebar row trigger swallows its first click and opens on
// the second. That reproduces on a clean main with the hover wrapper fully faded
// in and the app settled, so it is a pre-existing defect in the trigger and not
// something these specs should assert into place — retry past it here and fix it
// on its own. The in-session header trigger has no such wrapper and opens first
// time, which is why only this helper retries.
async function clickUntilOpen(page: Page, trigger: ReturnType<Page["locator"]>) {
  await expect(async () => {
    await trigger.click()
    await expect(content(page)).toHaveCount(1, { timeout: 1000 })
  }).toPass({ timeout: 15_000 })
}

// Reads the colour the danger token resolves to right now, rather than pinning a
// hex, so a theme change moves the expectation with it.
async function dangerColor(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("span")
    probe.style.color = "var(--v2-state-fg-danger)"
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  })
}

async function expectDeleteReadsAsDestructive(page: Page) {
  // Ellipsis dropped deliberately — Share keeps its own, so this is not a blanket
  // strip of the convention.
  await expect(label(page, "Delete")).toHaveText("Delete")
  await expect(label(page, "Share")).toHaveText("Share...")

  // Red comes from `--menu-v2-fg`, the item's own colour hook in menu-v2.css. A
  // text utility on the item would not reach the label span, which sets its own
  // colour — so this asserts the label, not the row.
  const danger = await dangerColor(page)
  await expect(label(page, "Delete")).toHaveCSS("color", danger)
  await expect(label(page, "Archive")).not.toHaveCSS("color", danger)

  // Highlighting only swaps the background, so the colour has to survive hover.
  await items(page).filter({ hasText: "Delete" }).hover()
  await expect(label(page, "Delete")).toHaveCSS("color", danger)
}

test("Delete reads as destructive in the sidebar row menu", async ({ page }) => {
  await boot(page)
  await page.goto("/")

  const sidebar = page.locator('[data-component="app-sidebar"]')
  const row = sidebar.locator('[data-component="sidebar-session-row"]').first()
  await expectAppVisible(row)
  // Wait for the hover-reveal wrapper to finish fading before clicking — the
  // button itself is "visible" to Playwright at opacity 0, so it is no signal.
  await row.hover()
  await expect(sidebar.locator('[data-slot="session-row-actions"]').first()).toHaveCSS("opacity", "1")

  await clickUntilOpen(page, sidebar.locator('[data-action="session-menu"]').first())
  await expectDeleteReadsAsDestructive(page)
})

test("Delete reads as destructive in the in-session header menu", async ({ page }) => {
  await boot(page)
  await page.goto(`/${base64Encode(fixture.directory)}/session/${fixture.targetID}`)

  // The header menu carries no data-action hook, only its aria-label, and it is
  // scoped to main so the sidebar row triggers cannot match.
  const trigger = page.locator("main").getByRole("button", { name: "More options" }).first()
  await expectAppVisible(trigger)
  await trigger.click()
  await expectAppVisible(content(page))

  await expectDeleteReadsAsDestructive(page)
})
