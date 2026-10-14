import { Icon } from "@opencode-ai/ui/v2/icon"
import { useLocation, useNavigate } from "@solidjs/router"
import { useLanguage } from "@/context/language"
import { HOME_PROJECT_NAV_LABEL, HOME_PROJECT_NAV_ROW } from "@/pages/home"

// Fork-only: the sidebar's Skill Hub entry, rendered directly above Settings
// (see app-sidebar.tsx). The pages behind it talk to the connected server, so
// the entry is there in the web app and the desktop app alike.
export function SkillHubNav() {
  const language = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const active = () => location.pathname === "/skills" || location.pathname.startsWith("/skills/")

  return (
    <button
      type="button"
      data-component="skill-hub-nav"
      data-selected={active() ? "" : undefined}
      class={`${HOME_PROJECT_NAV_ROW} text-v2-text-text-faint [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted`}
      onClick={() => navigate("/skills")}
    >
      <Icon name="grid-plus" size="small" />
      <span class={HOME_PROJECT_NAV_LABEL}>{language.t("sidebar.skillhub")}</span>
    </button>
  )
}
