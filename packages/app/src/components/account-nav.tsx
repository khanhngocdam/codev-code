import { DOCS_URL } from "@codev/brand"
import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import type { GatewayAccount } from "@/gateway/types"
import { HOME_PROJECT_NAV_LABEL, HOME_PROJECT_NAV_ROW } from "@/pages/home"
import { showToast } from "@/utils/toast"

// Fork-only: the sidebar's account entry, rendered directly under Settings
// (see app-sidebar.tsx). Logged out it is a "Log in" row that opens the same
// configure dialog as the Log in/Configure command; logged in it is an
// initials avatar whose menu holds Help (which lives only here) and Log out.
// Hidden entirely when the platform has no SSO bridge (the web build).
export function AccountNav() {
  const language = useLanguage()
  const platform = usePlatform()
  const command = useCommand()

  const sso = platform.gatewaySso
  if (!sso) return null

  const [account, setAccount] = createSignal<GatewayAccount | null>(null)
  const refresh = () => void sso.getAccount().then(setAccount)
  onMount(() => {
    refresh()
    // Login and logout both emit a state event — in every window — so the
    // avatar follows the auth file without polling it.
    onCleanup(sso.subscribe(refresh))
  })

  const logout = async () => {
    try {
      await sso.logout()
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    }
    refresh()
  }

  return (
    <Show
      when={account()}
      fallback={
        <button
          type="button"
          data-component="account-nav"
          class={`${HOME_PROJECT_NAV_ROW} text-v2-text-text-faint [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted`}
          onClick={() => command.trigger("gateway.apiKey.new")}
        >
          <PersonIcon />
          <span class={HOME_PROJECT_NAV_LABEL}>{language.t("sidebar.login")}</span>
        </button>
      }
    >
      {(current) => (
        <MenuV2 gutter={6} modal={false} placement="top-start">
          {/* The rows above are full-width buttons; this one is deliberately
              just the circle (per design), left-aligned to the rows' px-1.5
              text inset. The email rides on title for hover disambiguation. */}
          <MenuV2.Trigger
            data-component="account-nav"
            class="ml-1.5 flex size-8 shrink-0 cursor-default items-center justify-center rounded-full border-0 bg-v2-background-bg-layer-03 text-[12px] [font-weight:530] text-v2-text-text-base [box-shadow:inset_0_0_0_0.5px_var(--v2-border-border-muted)] transition-[box-shadow] duration-[120ms] hover:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-muted)] focus-visible:outline-none focus-visible:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-muted)]"
            aria-label={language.t("sidebar.account")}
            title={current().email}
          >
            {initials(current())}
          </MenuV2.Trigger>
          <MenuV2.Portal>
            <MenuV2.Content>
              <MenuV2.Group>
                {/* Who this menu acts for — a label, not an item. */}
                <MenuV2.GroupLabel>{current().email}</MenuV2.GroupLabel>
                <MenuV2.Item onSelect={() => platform.openExternal(DOCS_URL)}>{language.t("sidebar.help")}</MenuV2.Item>
                <MenuV2.Separator />
                {/* Danger colour comes from the item's own `--menu-v2-fg` rather
                    than a text utility: menu-v2.css colours the label span
                    directly, so a class on the item would not reach it. */}
                <MenuV2.Item style={{ "--menu-v2-fg": "var(--v2-state-fg-danger)" }} onSelect={() => void logout()}>
                  {language.t("sidebar.logout")}
                </MenuV2.Item>
              </MenuV2.Group>
            </MenuV2.Content>
          </MenuV2.Portal>
        </MenuV2>
      )}
    </Show>
  )
}

// Two initials from the display name: first letters of the first and *last*
// words — not the first two — so a family-name-first name like "Nguyễn Hoàng
// Minh" yields NM (family + given name) rather than family + middle. A single
// word gives its first two characters; the email's local part is the fallback.
// Array.from splits by code point so non-BMP letters survive.
function initials(account: GatewayAccount) {
  const source = account.displayName.trim() || account.email.split("@")[0]
  const words = source.split(/\s+/).filter(Boolean)
  if (words.length >= 2) return `${Array.from(words[0])[0]}${Array.from(words[words.length - 1])[0]}`.toUpperCase()
  return Array.from(words[0] ?? "?")
    .slice(0, 2)
    .join("")
    .toUpperCase()
}

// The v2 icon set has no person glyph, and its Icon component falls back to
// "plus" for unknown names — an inline SVG keeps upstream icon.tsx untouched.
// Sized and slotted like Icon size="small" so the row styles reach it.
function PersonIcon() {
  return (
    <svg
      data-slot="icon-svg"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="shrink-0"
    >
      <circle cx="8" cy="5.25" r="2.75" />
      <path d="M2.75 13.5c0-2.35 2.35-4 5.25-4s5.25 1.65 5.25 4" />
    </svg>
  )
}
