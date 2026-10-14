import { expect, test, type Page } from "@playwright/test"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const sidebar = (page: Page) => page.locator('[data-component="app-sidebar"]')
const rows = (page: Page) => sidebar(page).locator('[data-component="sidebar-session-row"]')

const alpha = "C:/OpenCode/Alpha"
const beta = "C:/OpenCode/Beta"

const project = (id: string, worktree: string, name: string) => ({
  id,
  worktree,
  vcs: "git",
  name,
  time: { created: 1700000000000, updated: 1700000000000 },
  sandboxes: [],
})

const session = (id: string, directory: string, title: string, updated: number) => ({
  id,
  slug: id,
  projectID: directory === alpha ? "proj_alpha" : "proj_beta",
  directory,
  title,
  version: "dev",
  time: { created: 1700000000000, updated: updated },
})

// The sidebar listed every project's sessions whenever no project was selected,
// which is how a fresh window starts: Recents became a pile of two projects, and
// because a row is marked open when its session has a tab anywhere while tab
// strips are per-project, rows in two different projects looked active at once.
test("lists only the last project's sessions on a fresh window", async ({ page }) => {
  await mockOpenCodeServer(page, {
    directory: alpha,
    project: project("proj_alpha", alpha, "alpha"),
    projects: [project("proj_alpha", alpha, "alpha"), project("proj_beta", beta, "beta")],
    provider: { all: [], connected: [], default: {} },
    sessions: [
      session("ses_beta_one", beta, "Beta session", 1700000002000),
      session("ses_alpha_one", alpha, "Alpha session", 1700000001000),
    ],
    pageMessages: () => ({ items: [] }),
  })
  // Both projects open, alpha last — and no stored home selection, so the
  // sidebar has to decide for itself.
  await page.addInitScript(
    ([a, b]) => {
      localStorage.setItem(
        "codev.global.dat:server",
        JSON.stringify({
          projects: {
            local: [
              { worktree: a, expanded: true },
              { worktree: b, expanded: true },
            ],
          },
          lastProject: { local: a },
        }),
      )
    },
    [alpha, beta],
  )

  await page.goto("/")
  await expectAppVisible(rows(page).first())

  // Alpha is the last project, so only its session is listed.
  await expect(rows(page)).toHaveCount(1)
  await expect(sidebar(page)).toContainText("Alpha session")
  await expect(sidebar(page)).not.toContainText("Beta session")
})

// Deselecting a project (clicking the selected one) has to show nothing rather
// than falling back to every project's sessions — the pile the union produced.
// Selecting beta first is what proves the session index actually loaded, so the
// empty assertion afterwards means "scoped out", not "not fetched yet".
test("shows no sessions once the selected project is deselected", async ({ page }) => {
  await mockOpenCodeServer(page, {
    directory: alpha,
    project: project("proj_alpha", alpha, "alpha"),
    projects: [project("proj_alpha", alpha, "alpha"), project("proj_beta", beta, "beta")],
    provider: { all: [], connected: [], default: {} },
    sessions: [
      session("ses_beta_one", beta, "Beta session", 1700000002000),
      session("ses_alpha_one", alpha, "Alpha session", 1700000001000),
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(
    ([a, b]) => {
      localStorage.setItem(
        "codev.global.dat:server",
        JSON.stringify({
          projects: {
            local: [
              { worktree: a, expanded: true },
              { worktree: b, expanded: true },
            ],
          },
          lastProject: { local: a },
        }),
      )
    },
    [alpha, beta],
  )

  await page.goto("/")
  await expectAppVisible(rows(page).first())

  const betaRow = sidebar(page).locator('[data-component="home-project-row"]', { hasText: "beta" }).first()
  await betaRow.click()
  await expect(sidebar(page)).toContainText("Beta session")
  await expect(sidebar(page)).not.toContainText("Alpha session")

  // Clicking the selected project clears the selection.
  await betaRow.click()
  await expect(rows(page)).toHaveCount(0)
  await expect(sidebar(page)).not.toContainText("Beta session")
  await expect(sidebar(page)).not.toContainText("Alpha session")
})
