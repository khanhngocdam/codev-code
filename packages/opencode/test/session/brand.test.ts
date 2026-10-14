import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import path from "path"
import { brandLeaks, PRODUCT_NAME } from "@codev/brand"
import { SkillPlugin } from "@opencode-ai/core/plugin/skill"
import type { Provider } from "../../src/provider/provider"
import { SystemPrompt } from "../../src/session/system"

const SRC = path.join(import.meta.dir, "../../src")

const model = (id: string) => ({ api: { id }, providerID: "test" }) as Provider.Model

// One id per branch of SystemPrompt.provider, so a prompt file that stops being
// reachable — or a new branch — shows up here.
const MODELS = [
  "unmatched-model-v1",
  "MiniMax/MiniMax-M3",
  "claude-opus-4",
  "gemini-2.5-pro",
  "gpt-5",
  "gpt-5-codex",
  "gpt-4o",
  "kimi-k2-thinking",
  "trinity-large",
  "meta/muse-spark-preview",
]

describe("brand", () => {
  test("every provider prompt introduces the fork by name", () => {
    for (const id of MODELS) {
      const prompt = SystemPrompt.provider(model(id))[0]
      expect(prompt).toContain(PRODUCT_NAME)
      expect(brandLeaks(prompt)).toEqual([])
    }
  })

  test("provider prompts route support at the fork", () => {
    const prompt = SystemPrompt.provider(model("unmatched-model-v1"))[0]
    expect(prompt).toContain("https://github.com/quickbeard/codev-code/issues")
    // Literal, not DOCS_URL, so this independently pins the docs base the model
    // is handed. Base64 for the same reason codev-brand encodes it.
    expect(prompt).toContain(atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4vY29kZXYvZW4vZG9jcy9jb2Rl"))
    expect(prompt).not.toContain("anomalyco")
  })

  // The tripwire: prompt and tool-description files stay byte-identical to
  // upstream, so an upstream sync that introduces a new phrasing of the upstream
  // product name fails here instead of shipping to users unrebranded.
  test("the rebrand rules cover every embedded prompt and tool description", () => {
    const files = [...new Bun.Glob("**/*.txt").scanSync(SRC)].toSorted()
    expect(files.length).toBeGreaterThan(20)

    const leaks = files.flatMap((file) =>
      brandLeaks(readFileSync(path.join(SRC, file), "utf8")).map((line) => `${file}: ${line.trim()}`),
    )
    expect(leaks).toEqual([])
  })

  test("the built-in customize skill is rebranded", () => {
    expect(brandLeaks(SkillPlugin.CustomizeOpencodeContent)).toEqual([])
    expect(SkillPlugin.CustomizeOpencodeContent).toContain(PRODUCT_NAME)
  })
})
