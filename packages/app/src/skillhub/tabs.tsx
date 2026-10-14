import { SegmentedControlItemV2, SegmentedControlV2 } from "@opencode-ai/ui/v2/segmented-control-v2"
import { useLocation, useNavigate } from "@solidjs/router"
import { useLanguage } from "@/context/language"

// The Skill Hub's two halves — single skills (desktop-only, over the Electron
// bridge) and Skill Stacks (over the server) — share one sidebar entry, so
// they switch here rather than each taking a nav row.
export function SkillHubTabs() {
  const language = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const current = () => (location.pathname === "/skills/stacks" ? "stacks" : "skills")

  return (
    <SegmentedControlV2
      value={current()}
      onChange={(value) => {
        if (value === "stacks") navigate("/skills/stacks")
        if (value === "skills") navigate("/skills")
      }}
    >
      <SegmentedControlItemV2 value="skills">{language.t("skillhub.tabs.skills")}</SegmentedControlItemV2>
      <SegmentedControlItemV2 value="stacks">{language.t("skillhub.tabs.stacks")}</SegmentedControlItemV2>
    </SegmentedControlV2>
  )
}
