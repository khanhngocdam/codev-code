import { base64Encode } from "@opencode-ai/core/util/encode"
import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const section = (page: Page, name: string) => sidebar(page).locator(`[data-section="${name}"]`)
const rowsIn = (page: Page, name: string) => section(page, name).locator('[data-component="sidebar-session-row"]')
const pinnedToggle = (page: Page) => section(page, "pinned").locator('[data-action="sidebar-section-toggle"]')
const menuContent = (page: Page) => page.locator('[data-component="menu-v2-content"]')
// Exact text: "Unpin" contains "Pin", so a substring match cannot tell the two
// labels apart — which is the whole thing the toggle test is checking.
const menuItem = (page: Page, label: string) =>
  menuContent(page)
    .locator('[data-component="menu-v2-item"]')
    .filter({ hasText: new RegExp(`^${label}$`) })

const TARGET = "Example Game: sample jump movement & sample physics analysis"
const SOURCE = "Uncommitted changes inquiry"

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
  await expect(rowsIn(page, "recents").first()).toBeVisible({ timeout: 30_000 })
}

// Addressed by position rather than by walking up from the row, because the
// trigger is a sibling of the row button with no shared hook. Every caller acts
// on the first row of its section and asserts the title separately.
//
// Retried, because the row trigger swallows its first click and opens on the
// second — a pre-existing defect fixed separately in #185, not something this
// feature introduced or should assert into place.
async function openFirstRowMenu(page: Page, name: string) {
  await rowsIn(page, name).first().hover()
  const trigger = section(page, name).locator('[data-action="session-menu"]').first()
  await expect(async () => {
    await trigger.click()
    await expect(menuContent(page)).toHaveCount(1, { timeout: 1000 })
  }).toPass({ timeout: 15_000 })
}

async function pinFirstRecent(page: Page) {
  await expect(rowsIn(page, "recents").first()).toContainText(TARGET)
  await openFirstRowMenu(page, "recents")
  await menuItem(page, "Pin").click()
  await expect(rowsIn(page, "pinned")).toHaveCount(1)
}

test("pinning moves a session out of Recents and into Pinned, and it sticks", async ({ page }) => {
  await boot(page)

  // The header is present before the first pin, so the feature advertises
  // itself, but the body stays empty rather than spending a row on saying so.
  await expect(section(page, "pinned")).toBeVisible()
  await expect(pinnedToggle(page)).toBeVisible()
  await expect(rowsIn(page, "pinned")).toHaveCount(0)
  await expect(rowsIn(page, "recents")).toHaveCount(fixture.sessions.length)

  await pinFirstRecent(page)

  await expect(rowsIn(page, "pinned").first()).toContainText(TARGET)
  await expect(rowsIn(page, "recents")).toHaveCount(fixture.sessions.length - 1)
  await expect(section(page, "recents")).not.toContainText(TARGET)

  // Stored, not per mount.
  await page.reload()
  await expect(rowsIn(page, "pinned")).toHaveCount(1)
  await expect(rowsIn(page, "pinned").first()).toContainText(TARGET)
  await expect(rowsIn(page, "recents")).toHaveCount(fixture.sessions.length - 1)
})

test("the item reads Unpin once pinned, and unpinning returns the row to Recents", async ({ page }) => {
  await boot(page)
  await pinFirstRecent(page)

  await openFirstRowMenu(page, "pinned")
  await expect(menuItem(page, "Unpin")).toHaveCount(1)
  await expect(menuItem(page, "Pin")).toHaveCount(0)
  await menuItem(page, "Unpin").click()

  await expect(rowsIn(page, "pinned")).toHaveCount(0)
  await expect(rowsIn(page, "recents")).toHaveCount(fixture.sessions.length)
  await expect(section(page, "recents")).toContainText(TARGET)
})

test("Pin leads the menu, above the edit actions", async ({ page }) => {
  await boot(page)
  await openFirstRowMenu(page, "recents")

  const labels = await menuContent(page).locator('[data-component="menu-v2-item"]').allInnerTexts()
  expect(labels).toEqual(["Pin", "Rename", "Share...", "Archive", "Delete"])
})

test("Pinned hugs its rows instead of halving the column", async ({ page }) => {
  await boot(page)
  const recentsBefore = (await section(page, "recents").boundingBox())!
  expect(recentsBefore).not.toBeNull()

  await pinFirstRecent(page)

  const pinned = (await section(page, "pinned").boundingBox())!
  const recentsAfter = (await section(page, "recents").boundingBox())!
  expect(pinned).not.toBeNull()
  expect(recentsAfter).not.toBeNull()

  // Header (28) + gap (4) + one row (28). A flexing Pinned would be hundreds of
  // pixels tall here instead.
  expect(Math.round(pinned.height)).toBe(60)
  // And Recents gives up only what Pinned actually took, not half the column.
  // The 4px is the column's gap-4... which is 16px; allow the row gap plus
  // rounding on top of the section height.
  expect(recentsAfter.height).toBeGreaterThan(recentsBefore.height - pinned.height - 20)
})

test("the View all list grows a Pinned group above the dated ones", async ({ page }) => {
  await boot(page)
  await pinFirstRecent(page)

  const main = page.locator("main")
  await expectAppVisible(main.locator('[data-component="home-session-row"]').first())

  // The pinned session moves into the Pinned group rather than appearing in
  // both it and its date group.
  await expect(main.locator('[data-component="home-session-row"]').filter({ hasText: TARGET })).toHaveCount(1)

  const text = (await main.innerText()).replace(/\s+/g, " ")
  expect(text).toContain("Pinned")
  // Pinned heading, then its session, then the dated group below it.
  expect(text.indexOf("Pinned")).toBeLessThan(text.indexOf(TARGET))
  expect(text.indexOf(TARGET)).toBeLessThan(text.indexOf(SOURCE))
})

// --- coverage for the paths the first pass left unguarded ---

const PINNED_ROW_LIMIT = 5
// Header (28) + gap (4) + five rows at a 32px pitch, less the last row's gap.
const PINNED_MAX_BODY = PINNED_ROW_LIMIT * 32 - 4

function manySessions(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `ses_pin_${index}`,
    slug: `pin-${index}`,
    projectID: (fixture.project as { id: string }).id,
    directory: fixture.directory,
    title: `Pinnable session ${index}`,
    version: "dev",
    // Descending, so index 0 is newest and sits at the top of Recents.
    time: { created: 1700000000000 - index, updated: 1700000000000 - index },
  }))
}

async function bootWith(page: Page, sessions: ReturnType<typeof manySessions>) {
  await mockOpenCodeServer(page, {
    sessions,
    provider: fixture.provider,
    directory: fixture.directory,
    project: fixture.project,
    pageMessages: () => ({ items: [] }),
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
  await expect(rowsIn(page, "recents").first()).toBeVisible({ timeout: 30_000 })
}

test("Pinned scrolls past its row limit instead of growing into Recents", async ({ page }) => {
  await bootWith(page, manySessions(PINNED_ROW_LIMIT + 2))
  const recentsBefore = (await section(page, "recents").boundingBox())!

  // Pin one past the limit. Each pin moves that row out of Recents, so the
  // first Recents row is a different session every time.
  for (let pinned = 0; pinned < PINNED_ROW_LIMIT + 1; pinned++) {
    await openFirstRowMenu(page, "recents")
    await menuItem(page, "Pin").click()
    await expect(rowsIn(page, "pinned")).toHaveCount(pinned + 1)
  }

  // All six are rendered — Pinned scrolls, unlike Recents, which truncates its
  // list to what fits.
  await expect(rowsIn(page, "pinned")).toHaveCount(PINNED_ROW_LIMIT + 1)

  // ScrollView caps the root and scrolls an inner viewport, so the overflow has
  // to be read off `.scroll-view__viewport`, not off the element carrying the
  // max-height.
  const list = section(page, "pinned").locator('[data-slot="sidebar-pinned-list"]')
  const capped = await list.evaluate((el) => el.clientHeight)
  expect(capped).toBeLessThanOrEqual(PINNED_MAX_BODY + 1)
  const viewport = await list
    .locator(".scroll-view__viewport")
    .evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }))
  expect(viewport.scroll).toBeGreaterThan(viewport.client)

  // And Recents keeps its space rather than being pushed out by the sixth pin.
  const recentsAfter = (await section(page, "recents").boundingBox())!
  expect(recentsAfter.height).toBeGreaterThan(recentsBefore.height - PINNED_MAX_BODY - 40)
})

test("pinning from the in-session header menu shows up in the sidebar", async ({ page }) => {
  await boot(page)
  await page.goto(`/${base64Encode(fixture.directory)}/session/${fixture.targetID}`)
  await expectAppVisible(page.locator("main").getByText(TARGET).first())

  // The header resolves the server a pin belongs to independently of the
  // sidebar (params.serverKey ?? the current connection). If the two ever
  // disagree the pin lands under a key the sidebar does not read, and this row
  // never appears — which is exactly the failure DIVERGENCES warns about.
  const trigger = page.locator("main").getByRole("button", { name: "More options" }).first()
  await expectAppVisible(trigger)
  await trigger.click()
  await expectAppVisible(menuContent(page))
  await expect(menuItem(page, "Pin")).toHaveCount(1)
  await menuItem(page, "Pin").click()

  await expect(rowsIn(page, "pinned")).toHaveCount(1)
  await expect(rowsIn(page, "pinned").first()).toContainText(TARGET)

  // And the header now offers the other direction.
  await trigger.click()
  await expectAppVisible(menuContent(page))
  await expect(menuItem(page, "Unpin")).toHaveCount(1)
})

test("deleting a pinned session drops its pin", async ({ page }) => {
  const sessions = manySessions(2)
  await bootWith(page, sessions)
  // The mock serves `/session` from this array by reference, so removing the
  // row here is what stops the index refetch resurrecting it. Registered after
  // the mock so it wins for DELETE and falls through for everything else.
  await page.route("**/session/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    const id = new URL(route.request().url()).pathname.split("/").pop()
    const index = sessions.findIndex((session) => session.id === id)
    if (index >= 0) sessions.splice(index, 1)
    return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
  })

  await openFirstRowMenu(page, "recents")
  await menuItem(page, "Pin").click()
  await expect(rowsIn(page, "pinned")).toHaveCount(1)

  await openFirstRowMenu(page, "pinned")
  await menuItem(page, "Delete").click()
  await page.getByRole("button", { name: "Delete session" }).click()

  await expect(rowsIn(page, "pinned")).toHaveCount(0)
  // The id must leave storage too: left behind, it would silently re-pin a
  // future session that reused it.
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem("codev.global.dat:sidebar.pinned") ?? ""))
    .not.toContain("ses_pin_0")
})

test("pins are stored per server, not in one flat list", async ({ page }) => {
  await boot(page)
  await pinFirstRecent(page)

  // The store is a record keyed by the server the pin was made against: session
  // ids are only unique within one, so a flat list would let a pin follow an id
  // onto a different server. Asserting the exact key, not just "some key" —
  // anything constant would satisfy the looser check.
  const serverKey = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
  const stored = await page.evaluate(() => localStorage.getItem("codev.global.dat:sidebar.pinned"))
  expect(stored).not.toBeNull()
  expect(JSON.parse(stored!)).toEqual({ sessions: { [serverKey]: [fixture.targetID] } })
})
