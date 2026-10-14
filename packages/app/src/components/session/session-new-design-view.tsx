import type { JSX } from "solid-js"
import { NEW_SESSION_CONTENT_WIDTH } from "@/pages/session/new-session-layout"

// Fork: no wordmark watermark. Upstream anchors the composer at 25.375% from the
// top to leave room for a `WordmarkV2` above it; with the mark gone that offset
// just parks the composer high in an empty pane, so the content centers instead.
// `WordmarkV2` itself is still exported (and rebranded) if it is reinstated.
//
// Fork: `bg-base`, not upstream's `bg-deep`. With the sidebar always on screen,
// bg-deep made this pane read as an extension of the window chrome while every
// session sits on a raised bg-base card (SessionPanelFrame in pages/session.tsx).
export function NewSessionDesignView(props: { children: JSX.Element }) {
  return (
    <div
      data-component="session-new-design"
      class="relative flex size-full items-center justify-center overflow-hidden bg-v2-background-bg-base px-6"
    >
      <div class={NEW_SESSION_CONTENT_WIDTH}>{props.children}</div>
    </div>
  )
}
