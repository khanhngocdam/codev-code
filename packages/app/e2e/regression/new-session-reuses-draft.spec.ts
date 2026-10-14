import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const newSession = (page: Page) => sidebar(page).locator('[data-action="sidebar-new-session"]')
const tabs = (page: Page) => page.locator("[data-titlebar-tab-slot]")
const draftTabs = (page: Page) => tabs(page).filter({ has: page.locator('a[href^="/new-session"]') })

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
  await expect(newSession(page)).toBeVisible({ timeout: 30_000 })
}

test("New session focuses the draft already open instead of stacking another", async ({ page }) => {
  await boot(page)
  expect(await draftTabs(page).count()).toBe(0)

  await newSession(page).click()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(draftTabs(page)).toHaveCount(1)
  const href = await draftTabs(page).locator("a").first().getAttribute("href")
  expect(href).toBeTruthy()

  // Navigate away so the second click is a real navigation rather than a no-op
  // on the page we are already sitting on.
  await sidebar(page).locator('[data-action="sidebar-view-all"]').click()
  await expect(page).not.toHaveURL(/\/new-session/)

  // The draft persists until it is promoted or closed, so a second New session
  // used to push an identical empty draft beside the first.
  await newSession(page).click()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(draftTabs(page)).toHaveCount(1)
  // And it is the same draft, not a replacement carrying a fresh id.
  expect(await draftTabs(page).locator("a").first().getAttribute("href")).toBe(href)
})

test("a third click still lands on the one draft", async ({ page }) => {
  await boot(page)
  for (let click = 0; click < 3; click++) {
    await newSession(page).click()
    await expect(page).toHaveURL(/\/new-session/)
    await sidebar(page).locator('[data-action="sidebar-view-all"]').click()
    await expect(page).not.toHaveURL(/\/new-session/)
  }
  await expect(draftTabs(page)).toHaveCount(1)
})

// The tab bar's + and mod+t share `openNewTab`, which resolves the project from
// whatever is on screen and then opened an unconditional draft. Both are
// labelled "New session", so they follow the same rule.
// By hook, not by accessible name: the sidebar row is also a button named
// "New session", so a role query would have matched it and quietly re-tested
// the path the tests above already cover.
const plusButton = (page: Page) => page.locator('[data-action="titlebar-new-tab"]')

test("the tab bar + goes to the draft already open", async ({ page }) => {
  await boot(page)
  await newSession(page).click()
  await expect(draftTabs(page)).toHaveCount(1)
  const href = await draftTabs(page).locator("a").first().getAttribute("href")

  await sidebar(page).locator('[data-action="sidebar-view-all"]').click()
  await expect(page).not.toHaveURL(/\/new-session/)

  await plusButton(page).click()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(draftTabs(page)).toHaveCount(1)
  expect(await draftTabs(page).locator("a").first().getAttribute("href")).toBe(href)
})

test("mod+t goes to the draft already open", async ({ page }) => {
  await boot(page)
  await newSession(page).click()
  await expect(draftTabs(page)).toHaveCount(1)
  const href = await draftTabs(page).locator("a").first().getAttribute("href")

  await sidebar(page).locator('[data-action="sidebar-view-all"]').click()
  await expect(page).not.toHaveURL(/\/new-session/)

  // Modifier read from the page, not the host: the Desktop Chrome profile
  // always reports Win32, so `mod` resolves to Control here (see #190).
  const mac = await page.evaluate(() => /(Mac|iPod|iPhone|iPad)/.test(navigator.platform))
  await page.keyboard.press(mac ? "Meta+t" : "Control+t")
  await expect(page).toHaveURL(/\/new-session/)
  await expect(draftTabs(page)).toHaveCount(1)
  expect(await draftTabs(page).locator("a").first().getAttribute("href")).toBe(href)
})

test("a new draft opens at the head of the tab strip, not after the sessions", async ({ page }) => {
  await mockOpenCodeServer(page, {
    sessions: fixture.sessions,
    provider: fixture.provider,
    directory: fixture.directory,
    project: fixture.project,
    pageMessages,
  })
  await page.addInitScript(
    ({ directory, seeded }) => {
      localStorage.setItem(
        "codev.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
      localStorage.setItem("codev.window.browser.dat:tabs", JSON.stringify(seeded))
    },
    {
      directory: fixture.directory,
      seeded: [
        { type: "session", server: "http://127.0.0.1:4096", sessionId: fixture.sourceID },
        { type: "session", server: "http://127.0.0.1:4096", sessionId: fixture.targetID },
      ],
    },
  )
  await page.goto("/")
  await expect(tabs(page)).toHaveCount(2)

  await newSession(page).click()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(tabs(page)).toHaveCount(3)

  // A draft is where you start, so it leads the strip rather than trailing
  // every session already open. Session tabs still append.
  await expect(tabs(page).first()).toContainText("New session")
  await expect(tabs(page).nth(1)).toContainText("Uncommitted changes inquiry")
})
