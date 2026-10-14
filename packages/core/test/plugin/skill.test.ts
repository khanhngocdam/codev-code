import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { SkillPlugin } from "@opencode-ai/core/plugin/skill"
import { SkillV2 } from "@opencode-ai/core/skill"
import { testEffect } from "../lib/effect"
import { host } from "./host"

const it = testEffect(AppNodeBuilder.build(SkillV2.node))

describe("SkillPlugin.Plugin", () => {
  it.effect("registers the built-in customize-codev skill", () =>
    Effect.gen(function* () {
      const skill = yield* SkillV2.Service
      yield* SkillPlugin.Plugin.effect(host({ skill: { ...skill, reload: skill.reload } }))

      expect(yield* skill.list()).toContainEqual(
        expect.objectContaining({
          name: "customize-codev",
          description: expect.stringContaining("CoDev Code's own configuration"),
        }),
      )
    }),
  )

  it.effect("serves the skill body under the fork's name", () =>
    Effect.gen(function* () {
      expect(SkillPlugin.CustomizeOpencodeContent).toContain("Customizing CoDev Code")
      // Identifiers the fork deliberately keeps must survive the rebrand.
      expect(SkillPlugin.CustomizeOpencodeContent).toContain("https://opencode.ai/config.json")
      expect(SkillPlugin.CustomizeOpencodeContent).toContain("@opencode-ai/plugin")
    }),
  )
})
