import { expect, test, type Page } from "@playwright/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const recents = (page: Page) => sidebar(page).locator('[data-section="recents"]')
const pinned = (page: Page) => sidebar(page).locator('[data-section="pinned"]')
const toggle = (page: Page) => recents(page).locator('[data-action="sidebar-section-toggle"]')
const pinnedToggle = (page: Page) => pinned(page).locator('[data-action="sidebar-section-toggle"]')
const viewAll = (page: Page) => recents(page).locator('[data-action="sidebar-view-all"]')
const sessionRows = (page: Page) => recents(page).locator('[data-component="sidebar-session-row"]')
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
  await expectAppVisible(toggle(page))
}

test("collapses Recents and remembers it across a reload", async ({ page }) => {
  await boot(page)

  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true")
  await expectAppVisible(viewAll(page))

  await toggle(page).click()
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(viewAll(page)).toHaveCount(0)

  // The collapse is stored per section, not per mount, so a fresh boot has to
  // come up folded — that is the whole point of persisting it.
  await page.reload()
  await expectAppVisible(toggle(page))
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(viewAll(page)).toHaveCount(0)
})

test("collapsing Recents moves neither its own header nor the bottom nav", async ({ page }) => {
  await boot(page)
  await expectAppVisible(settings(page))

  // The slack an expanded Recents was holding has to open up *between* the two:
  // the header stays under Projects where it was, and Settings stays on the
  // bottom edge. Growing the Projects list instead sinks the header to the
  // bottom of the column, which is the bug this guards.
  const before = { recents: await recents(page).boundingBox(), settings: await settings(page).boundingBox() }
  await toggle(page).click()
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(viewAll(page)).toHaveCount(0)
  const after = { recents: await recents(page).boundingBox(), settings: await settings(page).boundingBox() }

  expect(before.recents).not.toBeNull()
  expect(before.settings).not.toBeNull()
  expect(after.recents).not.toBeNull()
  expect(after.settings).not.toBeNull()
  expect(Math.abs(after.recents!.y - before.recents!.y)).toBeLessThan(2)
  expect(Math.abs(after.settings!.y - before.settings!.y)).toBeLessThan(2)
})

test("Pinned and Recents fold independently and each remembers its own state", async ({ page }) => {
  await boot(page)

  // Both are the same SidebarSection over one `sidebar.sections` record keyed by
  // name, so the risk worth pinning is that they share a key and move together.
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "true")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true")

  await pinnedToggle(page).click()
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true")
  await expectAppVisible(viewAll(page))

  await page.reload()
  await expectAppVisible(toggle(page))
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true")

  // And the reverse pairing, so neither is merely following the other.
  await toggle(page).click()
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "false")
  await pinnedToggle(page).click()
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "true")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
})

test("collapsing Pinned leaves Recents and the bottom nav where they are", async ({ page }) => {
  await boot(page)
  await expectAppVisible(settings(page))
  const before = { recents: await recents(page).boundingBox(), settings: await settings(page).boundingBox() }

  // Pinned is content-sized, so folding it frees only its rows' worth of space.
  // Recents is the flexible child and absorbs that; Settings must not move.
  await pinnedToggle(page).click()
  await expect(pinnedToggle(page)).toHaveAttribute("aria-expanded", "false")
  const after = { recents: await recents(page).boundingBox(), settings: await settings(page).boundingBox() }

  expect(before.settings).not.toBeNull()
  expect(after.settings).not.toBeNull()
  expect(Math.abs(after.settings!.y - before.settings!.y)).toBeLessThan(2)
  expect(after.recents!.height).toBeGreaterThanOrEqual(before.recents!.height)
})

test("the header toggles from the keyboard", async ({ page }) => {
  await boot(page)

  // The header is a real button carrying the label, so it has to be reachable
  // and operable without a pointer — that is what lets `aria-expanded` alone
  // name the control instead of a translated aria-label.
  await toggle(page).focus()
  await expect(toggle(page)).toBeFocused()

  await page.keyboard.press("Enter")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false")
  await expect(viewAll(page)).toHaveCount(0)

  await page.keyboard.press("Space")
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true")
  await expectAppVisible(viewAll(page))
})

test("View all is never pushed out of the list as the window shortens", async ({ page }) => {
  await boot(page)
  await expectAppVisible(viewAll(page))
  expect(await sessionRows(page).count()).toBe(fixture.sessions.length)

  // Recents draws only as many rows as fit and reserves the last slot for View
  // all (see recentsRowCapacity). The list clips with overflow-hidden, so
  // over-filling it does not push anything into the viewport's way — it just
  // silently cuts View all off. Compare against the list box rather than the
  // viewport, and sweep heights so the assertion does not depend on landing in
  // a lucky band.
  // Swept down past 400, where the flexible area drops under one row. View all
  // is withheld entirely at those sizes rather than drawn into space that clips
  // it, so the invariant holds all the way down: whole or absent, never cut in
  // half. 440 is in the sweep because the Pinned section takes a fixed 60px off
  // the column, which lifts the threshold that far up while it is expanded.
  for (const height of [900, 700, 560, 480, 440, 420, 400, 380, 360, 320]) {
    await page.setViewportSize({ width: 1280, height })
    // The row count is driven by a ResizeObserver, so the list is briefly still
    // filled for the old box after a resize. Poll rather than measure the frame
    // straight after: a genuine clip never resolves, so this waits out the
    // reflow without waiting away the failure.
    await expect(async () => {
      const list = await recents(page).locator('[data-slot="sidebar-recents-list"]').boundingBox()
      // Withheld outright once the list cannot hold a whole row — absent is a
      // pass, clipped is not.
      if ((await viewAll(page).count()) === 0) {
        expect({ height, listFits: (list?.height ?? 0) >= 28 }).toEqual({ height, listFits: false })
        return
      }
      const all = (await viewAll(page).boundingBox())!
      expect(list).not.toBeNull()
      expect(
        { height, bottomOverflow: Math.max(0, Math.round(all.y + all.height - (list!.y + list!.height))) },
        `View all is clipped at viewport height ${height}`,
      ).toEqual({ height, bottomOverflow: 0 })
    }).toPass({ timeout: 5000 })
  }
})
