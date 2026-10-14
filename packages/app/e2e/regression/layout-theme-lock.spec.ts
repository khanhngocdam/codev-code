import { expect, test, type Page } from "@playwright/test"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const directory = "C:/OpenCode/LayoutThemeLock"

// The layout switch and the theme picker are both gone, and neither is merely
// hidden: a profile that still carries the old preference has to come up on the
// shipped layout and the shipped theme anyway. These specs seed exactly the
// stored state that used to select the retired ones.
async function seed(page: Page, storage: Record<string, string>) {
  await mockOpenCodeServer(page, {
    directory,
    project: {
      id: "proj_layout_theme_lock",
      worktree: directory,
      vcs: "git",
      name: "layout-theme-lock",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: { all: [], connected: [], default: {} },
    sessions: [],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
  }, storage)
}

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')

test("boots the shipped layout for a profile that had the old one turned on", async ({ page }) => {
  // Exactly what the retired transition wrote: the preference off, plus a
  // launch version old enough that the upgrade migration would not flip it.
  await seed(page, {
    "settings.v3": JSON.stringify({ general: { newLayoutDesigns: false } }),
    "app-version.v1": JSON.stringify({ version: "1.17.20" }),
  })

  await page.goto("/")

  await expectAppVisible(sidebar(page))
  // app.tsx stamps this straight off the setting, so it is the setting.
  await expect(page.locator("body[data-new-layout]")).toHaveCount(1)
  await expect(page.locator("body.text-12-regular")).toHaveCount(0)
})

test("migrates a theme picked before the picker was removed, before first paint", async ({ page }) => {
  await seed(page, {
    "opencode-theme-id": "nightowl",
    "opencode-theme-css-light": "--background-base:#ff00ff;",
    "opencode-theme-css-dark": "--background-base:#ff00ff;",
  })
  // The old palette would only be on screen between the pre-mount script and
  // the app applying its own theme, and the app removes the element on the way
  // past. Watching for it is the only way to see that window from out here.
  await page.addInitScript(() => {
    Object.assign(window, { __sawStalePalette: false })
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && node.id === "oc-theme-preload") {
            Object.assign(window, { __sawStalePalette: true })
          }
        }
      }
      // `document.documentElement` does not exist yet at document_start, so the
      // observer has to be anchored on the document itself.
    }).observe(document, { childList: true, subtree: true })
  })

  await page.goto("/")

  await expectAppVisible(sidebar(page))
  await expect(page.locator("html")).toHaveAttribute("data-theme", "oc-2")
  expect(await page.evaluate(() => Reflect.get(window, "__sawStalePalette") === true)).toBe(false)
  await expect
    .poll(() =>
      page.evaluate(() => ({
        id: localStorage.getItem("opencode-theme-id"),
        light: localStorage.getItem("opencode-theme-css-light"),
        dark: localStorage.getItem("opencode-theme-css-dark"),
      })),
    )
    .toEqual({ id: "oc-2", light: null, dark: null })
})

test("ignores a theme another tab writes", async ({ page }) => {
  await seed(page, {})

  await page.goto("/")
  await expectAppVisible(sidebar(page))

  // The cross-tab storage listener takes whatever landed in localStorage, so it
  // is the one path into the theme that no UI change can close.
  await page.evaluate(() => {
    localStorage.setItem("opencode-theme-id", "dracula")
    window.dispatchEvent(
      new StorageEvent("storage", { key: "opencode-theme-id", newValue: "dracula", storageArea: localStorage }),
    )
  })

  await expect(page.locator("html")).toHaveAttribute("data-theme", "oc-2")
  await expect(page.locator("#oc-theme-preload")).toHaveCount(0)
})

test("offers no layout switch and no theme picker in settings", async ({ page }) => {
  // `layoutTransitionEligible` is what the retired transition gated the switch
  // on, so seeding it is what makes this a real assertion rather than one that
  // passes because the profile was never offered the switch anyway.
  await seed(page, {
    "settings.v3": JSON.stringify({ general: { layoutTransitionEligible: true } }),
  })

  await page.goto("/")
  await expectAppVisible(sidebar(page))
  await sidebar(page).getByRole("button", { name: "Settings" }).click()

  const dialog = page.locator(".settings-v2-dialog")
  await expectAppVisible(dialog)
  await expect(dialog.getByRole("heading", { name: "Appearance" })).toBeVisible()

  await expect(dialog.locator('[data-action="settings-new-layout-designs"]')).toHaveCount(0)
  await expect(dialog.getByText("New layout")).toHaveCount(0)
  await expect(dialog.locator('[data-action="settings-theme"]')).toHaveCount(0)
  // Light/dark survives as the only appearance choice.
  await expect(dialog.locator('[data-action="settings-color-scheme"]')).toBeVisible()
})
