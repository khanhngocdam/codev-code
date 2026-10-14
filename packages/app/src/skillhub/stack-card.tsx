import type { SkillStackCard } from "@opencode-ai/sdk/v2/client"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { For, Show } from "solid-js"
import { useLanguage } from "@/context/language"

// One Skill Stack. Text renders through Solid's interpolation only — hub
// strings are attacker-influenced and must never reach innerHTML.
export function StackCard(props: { stack: SkillStackCard; onInstall: () => void }) {
  const language = useLanguage()
  const owner = () => {
    const full = [props.stack.owner.firstName, props.stack.owner.lastName].filter((part) => part).join(" ")
    return full || props.stack.owner.username || ""
  }

  return (
    <div class="flex min-w-0 flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-base p-4">
      <div class="flex min-w-0 items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <span class="truncate text-[14px] font-[560] text-v2-text-text-base">{props.stack.name}</span>
          <div class="flex min-w-0 items-center gap-3 text-[12px] text-v2-text-text-faint">
            <Show when={owner()}>
              <span class="truncate">{owner()}</span>
            </Show>
            <span class="shrink-0">
              {language.t("skillstack.card.skills", { count: String(props.stack.skillCount) })}
            </span>
            <span class="shrink-0">
              {language.t("skillstack.card.members", { count: String(props.stack.memberCount) })}
            </span>
          </div>
        </div>
        <ButtonV2 class="shrink-0" onClick={() => props.onInstall()}>
          {language.t("skillstack.card.install")}
        </ButtonV2>
      </div>
      <Show when={props.stack.description}>
        <div class="line-clamp-2 text-[13px] leading-[1.2] text-v2-text-text-muted">{props.stack.description}</div>
      </Show>
      <Show when={props.stack.skills.length > 0}>
        <div class="flex flex-wrap gap-1.5">
          <For each={props.stack.skills}>
            {(skill) => (
              <span class="rounded border border-v2-border-border-base px-1.5 py-0.5 font-mono text-[11px] text-v2-text-text-muted">
                {skill.name}
              </span>
            )}
          </For>
          <Show when={props.stack.previewTruncated}>
            <span class="px-1.5 py-0.5 text-[11px] text-v2-text-text-faint">
              {language.t("skillstack.card.more", {
                // Schema.Number admits "NaN"/"Infinity" strings, so the generated type is not plain `number`.
                count: String(Number(props.stack.skillCount) - props.stack.skills.length),
              })}
            </span>
          </Show>
        </div>
      </Show>
    </div>
  )
}
