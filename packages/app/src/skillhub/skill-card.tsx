import type { SkillHubCard } from "@opencode-ai/sdk/v2/client"
import { useNavigate } from "@solidjs/router"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"

// One hub result. Text renders through Solid's interpolation only — hub
// strings are attacker-influenced and must never reach innerHTML.
export function SkillCard(props: { skill: SkillHubCard }) {
  const navigate = useNavigate()
  const language = useLanguage()
  const author = () => props.skill.author?.name || props.skill.author?.username || props.skill.provider

  return (
    <button
      type="button"
      class="flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg border border-v2-border-border-base bg-v2-background-bg-base p-4 text-left transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:outline focus-visible:outline-1 focus-visible:outline-v2-border-border-focus"
      onClick={() => navigate(`/skills/${encodeURIComponent(props.skill.id)}`)}
    >
      <div class="flex min-w-0 items-baseline gap-2">
        <span class="truncate text-[14px] font-[560] text-v2-text-text-base">{props.skill.name}</span>
        <Show when={props.skill.version}>
          <span class="shrink-0 text-[12px] text-v2-text-text-faint">v{props.skill.version}</span>
        </Show>
      </div>
      <div class="line-clamp-2 min-h-[2.4em] text-[13px] leading-[1.2] text-v2-text-text-muted">
        {props.skill.description}
      </div>
      <div class="flex min-w-0 items-center gap-3 text-[12px] text-v2-text-text-faint">
        <span class="truncate">{author()}</span>
        <span class="shrink-0" title={language.t("skillhub.detail.ratings")}>
          {/* Schema.Number admits "NaN"/"Infinity" strings, so the generated type is not plain `number`. */}★{" "}
          {Number(props.skill.stars) ? Number(props.skill.stars).toFixed(1) : "–"}
        </span>
        <span class="shrink-0" title={language.t("skillhub.detail.downloads")}>
          ↓ {props.skill.downloadCount}
        </span>
      </div>
    </button>
  )
}
