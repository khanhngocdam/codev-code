import type { JSX } from "solid-js"
import { Show } from "solid-js"
import { Icon } from "@opencode-ai/ui/v2/icon"
import { HOME_SECTION_LABEL } from "@/pages/home"

// A labelled section of the app sidebar whose body folds away behind its header.
// Recents is the first one; pinned sessions will be the next, so the two things
// every such section needs live here rather than in the caller: the header
// affordance, and the growth rule. An open section is a flexible child that
// soaks up the column's free height (which is what lets Recents size its list to
// the space left over); a collapsed one shrinks to its 28px header so whatever
// sits below it moves up.
export function SidebarSection(props: {
  // Stable id, not the label — it keys the persisted collapse state and is the
  // handle e2e selects on, so it must not move when the copy or locale does.
  name: string
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  // Whether an open section claims the column's free height. Only one section
  // should: with two of them flexing, they split the column in half and the
  // shorter one is left holding empty space. Recents takes the default; Pinned
  // opts out and sizes itself to its rows.
  grow?: boolean
  class?: string
  children: JSX.Element
}) {
  const flexible = () => props.open && props.grow !== false
  return (
    <section
      data-component="sidebar-section"
      data-section={props.name}
      class={`flex min-h-0 min-w-0 flex-col gap-1 ${flexible() ? "flex-1" : "shrink-0"} ${props.class ?? ""}`}
      aria-label={props.label}
    >
      {/* The whole header row is the toggle, and it carries the label text, so
          `aria-expanded` alone names the control — no separate aria-label to
          keep translated. The chevron trails the label instead of leading it so
          section headers stay left-aligned with the Projects header above and
          with the row labels below. */}
      <button
        type="button"
        data-action="sidebar-section-toggle"
        class="flex h-7 min-w-0 shrink-0 items-center gap-1 rounded-[6px] px-1.5 hover:bg-v2-background-bg-layer-01"
        aria-expanded={props.open}
        onClick={() => props.onOpenChange(!props.open)}
      >
        <span class={HOME_SECTION_LABEL}>{props.label}</span>
        <Icon
          name="chevron-down"
          size="small"
          class="shrink-0 text-v2-icon-icon-muted transition-transform duration-150 ease-in-out"
          style={{ transform: `rotate(${props.open ? 0 : -90}deg)` }}
        />
      </button>
      <Show when={props.open}>{props.children}</Show>
    </section>
  )
}
