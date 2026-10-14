/// <reference path="../markdown.d.ts" />

export * as SkillPlugin from "./skill"

import { define } from "./internal"
import { rebrand } from "@codev/brand"
import { Effect } from "effect"
import { AbsolutePath } from "../schema"
import { SkillV2 } from "../skill"
import customizeOpencodeContent from "./skill/customize-opencode.md" with { type: "text" }

// The markdown body stays byte-identical to upstream; product names are rewritten
// on the way out so upstream edits to it keep applying cleanly.
export const CustomizeOpencodeContent = rebrand(customizeOpencodeContent)

export const Plugin = define({
  id: "skill",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.skill.transform((draft) => {
      draft.source(
        SkillV2.EmbeddedSource.make({
          type: "embedded",
          skill: SkillV2.Info.make({
            name: "customize-codev",
            description:
              "Use ONLY when the user is editing or creating CoDev Code's own configuration: codev.json, codev.jsonc, files under .codev/, or files under ~/.config/codev/. Also use when creating or fixing CoDev Code agents, subagents, commands, skills, plugins, MCP servers, or permission rules. Do not use for the user's own application code, or for any project that is not configuring CoDev Code itself.",
            location: AbsolutePath.make("/builtin/customize-codev.md"),
            content: CustomizeOpencodeContent,
          }),
        }),
      )
    })
  }),
})
