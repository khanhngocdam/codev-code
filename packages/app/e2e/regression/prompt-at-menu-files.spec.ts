import { expect, test } from "@playwright/test"
import { base64Encode } from "@opencode-ai/core/util/encode"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const directory = "C:/OpenCode/PromptAtMenu"
const projectID = "proj_prompt_at_menu"
const sessionID = "ses_prompt_at_menu"

// A bare "@" used to list only agents and references: the menu resolved its
// empty query without ever searching for files, so anyone with no editor tabs
// open saw none — which is most of what "@" is for.
test("a bare @ lists files, before agents", async ({ page }) => {
  const queries: string[] = []
  await mockOpenCodeServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "prompt-at-menu",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: { all: [], connected: [], default: {} },
    // Subagents: the menu hides primary agents, so the default mock list would
    // leave nothing to rank files against.
    agents: [
      { name: "build", mode: "primary" },
      { name: "explore", mode: "subagent" },
      { name: "general", mode: "subagent" },
    ],
    sessions: [
      {
        id: sessionID,
        slug: "prompt-at-menu",
        projectID,
        directory,
        title: "Prompt at menu",
        version: "dev",
        time: { created: 1700000000000, updated: 1700000000000 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    findFiles: ({ query }) => {
      queries.push(query)
      return ["src/index.ts", "package.json"]
    },
  })
  await page.addInitScript(() => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
  })

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  const composer = page.locator('[data-component="prompt-input-v2"]')
  const input = composer.locator('[data-component="prompt-input"]')
  await expectAppVisible(composer)

  await input.click()
  await page.keyboard.type("@")

  const options = page.locator("[data-suggestion-id]")
  await expect(options.first()).toBeVisible()
  // The empty query reached the search backend at all.
  expect(queries).toContain("")

  const labels = await options.allInnerTexts()
  const firstFile = labels.findIndex((label) => label.includes("src/index.ts"))
  const firstAgent = labels.findIndex((label) => label.includes("explore") || label.includes("general"))
  expect(firstFile).toBeGreaterThan(-1)
  expect(firstAgent).toBeGreaterThan(-1)
  expect(firstFile).toBeLessThan(firstAgent)
})
